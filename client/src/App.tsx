import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api/client';
import {
  isConfirmedSessionInvalidError as isAuthInvalidError,
  isRequestCancelledError as isCancelledError,
  reconcileInitialLoad,
} from './sessionState';
import { Language, translate } from './i18n/translations';
import {
  Bed,
  Building,
  Floor,
  NotificationItem,
  PaymentDueItem,
  Room,
  Warden,
} from './types';
import { AuthScreen } from './components/AuthScreen';
import { SetupWizard } from './components/SetupWizard';
import { FloorMapScreen } from './components/FloorMapScreen';
import { BedActionSheet } from './components/BedActionSheet';
import { AddRoomSheet, EditRoomSheet } from './components/RoomSheets';
import { AddFloorSheet, EditFloorSheet } from './components/FloorSheets';
import { PaymentsScreen } from './components/PaymentsScreen';
import { NotificationsSheet } from './components/NotificationsSheet';
import { UndoToast } from './components/ui/Primitives';

export function App() {
  const [lang, setLang] = useState<Language>('en');
  const [warden, setWarden] = useState<Warden | null>(null);
  const [booting, setBooting] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [building, setBuilding] = useState<Building | null>(null);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [selectedFloorId, setSelectedFloorId] = useState<string>('');
  const [screen, setScreen] = useState<'map' | 'payments'>('map');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryingLoad, setRetryingLoad] = useState(false);

  // Active sheets / modals
  const [selectedBedInfo, setSelectedBedInfo] = useState<{ bedId: string; roomId: string } | null>(
    null
  );
  const [addRoomOpen, setAddRoomOpen] = useState(false);
  const [editRoomInfo, setEditRoomInfo] = useState<{ roomId: string; index: number } | null>(null);
  const [addFloorOpen, setAddFloorOpen] = useState(false);
  const [editFloorId, setEditFloorId] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  // Payments & notifications data
  const [paymentItems, setPaymentItems] = useState<PaymentDueItem[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [busyBedId, setBusyBedId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);

  // Undo toast & global action feedback
  const [toast, setToast] = useState<{ logId: string; message: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const sessionVersionRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);

  const abortInFlight = useCallback(() => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
  }, []);

  const resetSessionState = useCallback(() => {
    setWarden(null);
    setSessionError(null);
    setBuilding(null);
    setFloors([]);
    setSelectedFloorId('');
    setScreen('map');
    setLoadError(null);
    setRetryingLoad(false);
    setSelectedBedInfo(null);
    setAddRoomOpen(false);
    setEditRoomInfo(null);
    setAddFloorOpen(false);
    setEditFloorId(null);
    setNotificationsOpen(false);
    setPaymentItems([]);
    setPaymentsLoading(false);
    setPaymentsError(null);
    setBusyBedId(null);
    setNotifications([]);
    setNotificationsError(null);
    setToast(null);
    setActionError(null);
    setActionBusy(false);
  }, []);

  const handleSignOut = useCallback(() => {
    sessionVersionRef.current += 1;
    abortInFlight();
    setStoredToken(null);
    resetSessionState();
    setBooting(false);
  }, [abortInFlight, resetSessionState]);

  const applyBuildingState = useCallback(
    (data: { building: Building | null; floors: Floor[] }, preferredFloorId?: string) => {
      setBuilding(data.building);
      setFloors(data.floors);
      setSelectedFloorId((prev) => {
        if (preferredFloorId && data.floors.some((f) => f.id === preferredFloorId)) {
          return preferredFloorId;
        }
        if (prev && data.floors.some((f) => f.id === prev)) {
          return prev;
        }
        return data.floors[0]?.id ?? '';
      });
    },
    []
  );

  const loadNotifications = useCallback(async (expectedSession: number, signal?: AbortSignal) => {
    try {
      const nData = await api.getNotifications({ signal });
      if (sessionVersionRef.current !== expectedSession) return;
      setNotifications(nData.notifications);
      setNotificationsError(null);
    } catch (err) {
      if (sessionVersionRef.current !== expectedSession || isCancelledError(err)) return;
      if (isAuthInvalidError(err)) {
        handleSignOut();
        return;
      }
      setNotificationsError(
        err instanceof Error ? err.message : 'Could not load reminders right now.'
      );
    }
  }, [handleSignOut]);

  const fetchAll = useCallback(
    async (expectedSession: number = sessionVersionRef.current, signal?: AbortSignal) => {
      setLoadError(null);
      setRetryingLoad(true);
      try {
        const [buildingResult, notificationsResult] = await Promise.allSettled([
          api.getBuilding({ signal }),
          api.getNotifications({ signal }),
        ]);
        if (sessionVersionRef.current !== expectedSession) return;

        const reconciled = reconcileInitialLoad({
          buildingResult,
          notificationsResult,
        });
        if (reconciled.shouldSignOut) {
          handleSignOut();
          return;
        }
        if (reconciled.buildingData) {
          applyBuildingState(reconciled.buildingData);
          setLoadError(null);
        } else if (reconciled.buildingError) {
          setLoadError(reconciled.buildingError);
        }

        if (reconciled.notifications) {
          setNotifications(reconciled.notifications);
          setNotificationsError(null);
        } else if (reconciled.notificationsError) {
          setNotificationsError(reconciled.notificationsError);
        }
      } finally {
        if (sessionVersionRef.current === expectedSession) {
          setRetryingLoad(false);
        }
      }
    },
    [applyBuildingState, handleSignOut]
  );

  const verifySessionAndLoad = useCallback(async () => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }

    abortInFlight();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const expectedSession = sessionVersionRef.current;

    setSessionError(null);
    setBooting(true);
    try {
      const res = await api.me({ signal: controller.signal });
      if (sessionVersionRef.current !== expectedSession) return;
      setWarden(res.warden);
      setSessionError(null);
      await fetchAll(expectedSession, controller.signal);
    } catch (err) {
      if (sessionVersionRef.current !== expectedSession || isCancelledError(err)) return;
      if (isAuthInvalidError(err)) {
        // Only clear the stored token when the server confirms it is invalid/expired.
        handleSignOut();
        return;
      }
      setSessionError(
        err instanceof Error
          ? err.message
          : 'Could not verify your session right now. Please try again.'
      );
    } finally {
      if (sessionVersionRef.current === expectedSession) {
        setBooting(false);
      }
    }
  }, [abortInFlight, fetchAll, handleSignOut]);

  useEffect(() => {
    void verifySessionAndLoad();
    return () => {
      sessionVersionRef.current += 1;
      abortInFlight();
    };
  }, [verifySessionAndLoad, abortInFlight]);

  const refreshPayments = useCallback(async () => {
    const expectedSession = sessionVersionRef.current;
    setPaymentsLoading(true);
    setPaymentsError(null);
    try {
      const res = await api.getPaymentsDue();
      if (sessionVersionRef.current !== expectedSession) return;
      setPaymentItems(res.items);
    } catch (err) {
      if (sessionVersionRef.current !== expectedSession || isCancelledError(err)) return;
      if (isAuthInvalidError(err)) {
        handleSignOut();
        return;
      }
      setPaymentsError(err instanceof Error ? err.message : 'Could not load due payments.');
    } finally {
      if (sessionVersionRef.current === expectedSession) {
        setPaymentsLoading(false);
      }
    }
  }, [handleSignOut]);

  async function handleAuthenticated(token: string, loggedInWarden: Warden) {
    sessionVersionRef.current += 1;
    abortInFlight();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const expectedSession = sessionVersionRef.current;

    resetSessionState();
    setStoredToken(token);
    setWarden(loggedInWarden);
    setBooting(true);
    try {
      await fetchAll(expectedSession, controller.signal);
    } finally {
      if (sessionVersionRef.current === expectedSession) {
        setBooting(false);
      }
    }
  }

  function showUndo(logId: string | null | undefined, message: string | undefined) {
    setActionError(null);
    if (logId && message) {
      setToast({ logId, message });
    }
  }

  // Derive currently inspected bed/room/floor from live state so sheets stay synced
  const activeFloor = floors.find((f) => f.id === selectedFloorId) ?? floors[0] ?? null;

  let activeBed: Bed | null = null;
  let activeBedRoom: Room | null = null;
  if (selectedBedInfo) {
    for (const f of floors) {
      const rm = f.rooms.find((r) => r.id === selectedBedInfo.roomId);
      if (rm) {
        const b = rm.beds.find((item) => item.id === selectedBedInfo.bedId);
        if (b) {
          activeBed = b;
          activeBedRoom = rm;
        }
        break;
      }
    }
  }

  const editRoomObj =
    editRoomInfo && activeFloor
      ? activeFloor.rooms.find((r) => r.id === editRoomInfo.roomId) ?? null
      : null;

  const editFloorObj = editFloorId ? floors.find((f) => f.id === editFloorId) ?? null : null;

  const unreadCount = notifications.filter((n) => !n.read).length;

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-brand-surface p-6">
        <div className="text-xl font-bold text-brand-ink">Loading Hostel Bed Tracker...</div>
      </div>
    );
  }

  if (sessionError && !warden) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-brand-surface p-6 text-center">
        <p role="alert" className="max-w-md text-xl font-bold text-alert-dangerBg">
          {sessionError}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => void verifySessionAndLoad()}
            className="min-h-[60px] rounded-card bg-brand-black px-6 text-xl font-bold text-white"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[60px] rounded-card border-2 border-brand-outline bg-brand-card px-6 text-xl font-bold text-brand-ink"
          >
            {translate(lang, 'signOut')}
          </button>
        </div>
      </div>
    );
  }

  if (!warden) {
    return (
      <AuthScreen
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-brand-surface p-6 text-center">
        <p role="alert" className="max-w-md text-xl font-bold text-alert-dangerBg">
          {loadError}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          <button
            type="button"
            disabled={retryingLoad}
            onClick={() => void fetchAll(sessionVersionRef.current)}
            className="min-h-[60px] rounded-card bg-brand-black px-6 text-xl font-bold text-white disabled:opacity-60"
          >
            {retryingLoad ? 'Loading...' : 'Try again'}
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[60px] rounded-card border-2 border-brand-outline bg-brand-card px-6 text-xl font-bold text-brand-ink"
          >
            {translate(lang, 'signOut')}
          </button>
        </div>
      </div>
    );
  }

  if (!building || floors.length === 0) {
    return (
      <SetupWizard
        lang={lang}
        onToggleLang={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
        onSignOut={handleSignOut}
        onFinishSetup={async (payload) => {
          const expectedSession = sessionVersionRef.current;
          const data = await api.setupBuilding(payload);
          if (sessionVersionRef.current !== expectedSession) return;
          applyBuildingState(data);
        }}
        onLoadDemo={async () => {
          const expectedSession = sessionVersionRef.current;
          const data = await api.loadDemo();
          if (sessionVersionRef.current !== expectedSession) return;
          applyBuildingState(data);
          await loadNotifications(expectedSession);
        }}
      />
    );
  }

  return (
    <>
      {actionError && (
        <div
          role="alert"
          className="fixed left-4 right-4 top-4 z-50 mx-auto flex max-w-lg items-center justify-between gap-3 rounded-card border-2 border-alert-dangerBg bg-red-50 px-4 py-3 text-base font-bold text-alert-dangerBg shadow-lg"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="min-h-[40px] shrink-0 rounded-tile border border-alert-dangerBg px-3 text-sm font-bold"
          >
            {translate(lang, 'close')}
          </button>
        </div>
      )}

      {screen === 'map' ? (
        <FloorMapScreen
          building={building}
          floors={floors}
          selectedFloorId={selectedFloorId}
          unreadNotifications={unreadCount}
          lang={lang}
          onSelectFloor={(id) => setSelectedFloorId(id)}
          onToggleLang={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))}
          onOpenPayments={() => {
            setScreen('payments');
            void refreshPayments();
          }}
          onOpenNotifications={() => {
            setNotificationsOpen(true);
            if (notificationsError) {
              void loadNotifications(sessionVersionRef.current);
            }
            if (unreadCount > 0) {
              const expectedSession = sessionVersionRef.current;
              void api
                .markNotificationsRead()
                .then(() => {
                  if (sessionVersionRef.current !== expectedSession) return;
                  setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                })
                .catch((err) => {
                  if (sessionVersionRef.current !== expectedSession) return;
                  setNotificationsError(
                    err instanceof Error ? err.message : 'Could not update reminder status.'
                  );
                });
            }
          }}
          onSelectBed={(bed, room) => setSelectedBedInfo({ bedId: bed.id, roomId: room.id })}
          onOpenAddRoom={() => setAddRoomOpen(true)}
          onOpenEditRoom={(room, index) => setEditRoomInfo({ roomId: room.id, index })}
          onOpenAddFloor={() => setAddFloorOpen(true)}
          onOpenEditFloor={(floor) => setEditFloorId(floor.id)}
          onSignOut={handleSignOut}
        />
      ) : (
        <PaymentsScreen
          items={paymentItems}
          loading={paymentsLoading}
          error={paymentsError}
          busyBedId={busyBedId}
          lang={lang}
          onBack={() => setScreen('map')}
          onRetry={() => void refreshPayments()}
          onMarkPaid={async (bedId) => {
            const expectedSession = sessionVersionRef.current;
            setBusyBedId(bedId);
            try {
              const data = await api.markPaymentReceived(bedId);
              if (sessionVersionRef.current !== expectedSession) return;
              applyBuildingState(data);
              showUndo(data.auditLogId, data.summary);
              await refreshPayments();
            } finally {
              if (sessionVersionRef.current === expectedSession) {
                setBusyBedId(null);
              }
            }
          }}
        />
      )}

      {/* Bed Action Sheet */}
      <BedActionSheet
        open={Boolean(activeBed && activeBedRoom)}
        bed={activeBed}
        room={activeBedRoom}
        lang={lang}
        busy={actionBusy}
        onClose={() => setSelectedBedInfo(null)}
        onSetFree={async (bed) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, { status: 'FREE' });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onSavePermanent={async (bed, name, payDay) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, {
              status: 'PERMANENT',
              name,
              payDay,
            });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onSaveDaily={async (bed, guestName, days) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, {
              status: 'DAILY',
              name: guestName,
              days,
            });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onMarkPaymentReceived={async (bed) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.markPaymentReceived(bed.id);
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Add Room Sheet */}
      <AddRoomSheet
        open={addRoomOpen}
        floor={activeFloor}
        lang={lang}
        busy={actionBusy}
        onClose={() => setAddRoomOpen(false)}
        onCreateRoom={async (floorId, name, bedCount) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.addRoom(floorId, name, bedCount);
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data, floorId);
            setAddRoomOpen(false);
            showUndo(data.auditLogId, `Added ${name} (${bedCount} beds)`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Edit Room Sheet */}
      <EditRoomSheet
        open={Boolean(editRoomObj)}
        room={editRoomObj}
        roomIndex={
          editRoomObj && activeFloor
            ? activeFloor.rooms.findIndex((r) => r.id === editRoomObj.id)
            : 0
        }
        totalRooms={activeFloor?.rooms.length ?? 0}
        lang={lang}
        busy={actionBusy}
        onClose={() => setEditRoomInfo(null)}
        onSaveRoom={async (roomId, name, bedCount) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateRoom(roomId, { name, bedCount });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setEditRoomInfo(null);
            showUndo(data.auditLogId, `Updated ${name}`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onMoveRoom={async (roomId, direction) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateRoom(roomId, { direction });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            showUndo(data.auditLogId, `Moved room ${direction}`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onDeleteRoom={async (roomId) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const deletedName = editRoomObj?.name ?? 'room';
            const data = await api.deleteRoom(roomId);
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setEditRoomInfo(null);
            showUndo(data.auditLogId, `Deleted ${deletedName}`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Add Floor Sheet */}
      <AddFloorSheet
        open={addFloorOpen}
        nextOrder={floors.length}
        lang={lang}
        busy={actionBusy}
        onClose={() => setAddFloorOpen(false)}
        onCreateFloor={async (name) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.addFloor(name);
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data, data.createdFloorId);
            setAddFloorOpen(false);
            showUndo(data.auditLogId, `Added ${name} floor`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Edit Floor Sheet */}
      <EditFloorSheet
        open={Boolean(editFloorObj)}
        floor={editFloorObj}
        canDeleteFloor={floors.length > 1}
        lang={lang}
        busy={actionBusy}
        onClose={() => setEditFloorId(null)}
        onRenameFloor={async (floorId, name) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const data = await api.updateFloor(floorId, { name });
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data, floorId);
            setEditFloorId(null);
            showUndo(data.auditLogId, `Renamed floor to ${name}`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
        onDeleteFloor={async (floorId) => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            const deletedName = editFloorObj?.name ?? 'floor';
            const data = await api.deleteFloor(floorId);
            if (sessionVersionRef.current !== expectedSession) return;
            applyBuildingState(data);
            setEditFloorId(null);
            showUndo(data.auditLogId, `Deleted ${deletedName} floor`);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Notifications Sheet */}
      <NotificationsSheet
        open={notificationsOpen}
        notifications={notifications}
        error={notificationsError}
        lang={lang}
        busy={actionBusy}
        onClose={() => setNotificationsOpen(false)}
        onRetry={() => loadNotifications(sessionVersionRef.current)}
        onRunNow={async () => {
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          try {
            await api.runNotificationsNow();
            if (sessionVersionRef.current !== expectedSession) return;
            const nData = await api.getNotifications();
            if (sessionVersionRef.current !== expectedSession) return;
            setNotifications(nData.notifications);
            setNotificationsError(null);
          } finally {
            if (sessionVersionRef.current === expectedSession) setActionBusy(false);
          }
        }}
      />

      {/* Undo Toast */}
      <UndoToast
        message={toast?.message ?? null}
        undoLabel={translate(lang, 'undo')}
        closeLabel={translate(lang, 'close')}
        busy={actionBusy}
        onDismiss={() => setToast(null)}
        onUndo={() => {
          if (!toast) return;
          const targetLogId = toast.logId;
          const expectedSession = sessionVersionRef.current;
          setActionBusy(true);
          setActionError(null);
          void api
            .undo(targetLogId)
            .then(async (data) => {
              if (sessionVersionRef.current !== expectedSession) return;
              applyBuildingState(data);
              setToast(null);
              if (screen === 'payments') {
                await refreshPayments();
              }
            })
            .catch((err) => {
              if (sessionVersionRef.current !== expectedSession) return;
              if (isAuthInvalidError(err)) {
                handleSignOut();
                return;
              }
              setActionError(err instanceof Error ? err.message : 'Could not undo that change.');
            })
            .finally(() => {
              if (sessionVersionRef.current === expectedSession) {
                setActionBusy(false);
              }
            });
        }}
      />
    </>
  );
}

export default App;
