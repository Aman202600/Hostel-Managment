import { useCallback, useEffect, useState } from 'react';
import { api, getStoredToken, setStoredToken } from './api/client';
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

  const [building, setBuilding] = useState<Building | null>(null);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [selectedFloorId, setSelectedFloorId] = useState<string>('');
  const [screen, setScreen] = useState<'map' | 'payments'>('map');
  const [loadError, setLoadError] = useState<string | null>(null);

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
  const [busyBedId, setBusyBedId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Undo toast
  const [toast, setToast] = useState<{ logId: string; message: string } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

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

  const fetchAll = useCallback(async () => {
    setLoadError(null);
    const [bData, nData] = await Promise.all([api.getBuilding(), api.getNotifications()]);
    applyBuildingState(bData);
    setNotifications(nData.notifications);
  }, [applyBuildingState]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }

    api
      .me()
      .then(async (res) => {
        setWarden(res.warden);
        await fetchAll();
      })
      .catch(() => {
        setStoredToken(null);
        setWarden(null);
      })
      .finally(() => setBooting(false));
  }, [fetchAll]);

  const refreshPayments = useCallback(async () => {
    setPaymentsLoading(true);
    try {
      const res = await api.getPaymentsDue();
      setPaymentItems(res.items);
    } finally {
      setPaymentsLoading(false);
    }
  }, []);

  async function handleAuthenticated(token: string, loggedInWarden: Warden) {
    setStoredToken(token);
    setWarden(loggedInWarden);
    setBooting(true);
    try {
      await fetchAll();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load hostel.');
    } finally {
      setBooting(false);
    }
  }

  function handleSignOut() {
    setStoredToken(null);
    setWarden(null);
    setBuilding(null);
    setFloors([]);
    setToast(null);
    setScreen('map');
  }

  function showUndo(logId: string | null | undefined, message: string | undefined) {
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
        <p className="text-xl font-bold text-alert-dangerBg">{loadError}</p>
        <button
          type="button"
          onClick={() => void fetchAll()}
          className="min-h-[60px] rounded-card bg-brand-black px-6 text-xl font-bold text-white"
        >
          Try again
        </button>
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
          const data = await api.setupBuilding(payload);
          applyBuildingState(data);
        }}
        onLoadDemo={async () => {
          const data = await api.loadDemo();
          applyBuildingState(data);
          const nData = await api.getNotifications();
          setNotifications(nData.notifications);
        }}
      />
    );
  }

  return (
    <>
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
          onOpenNotifications={async () => {
            setNotificationsOpen(true);
            if (unreadCount > 0) {
              await api.markNotificationsRead();
              setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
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
          busyBedId={busyBedId}
          lang={lang}
          onBack={() => setScreen('map')}
          onMarkPaid={async (bedId) => {
            setBusyBedId(bedId);
            try {
              const data = await api.markPaymentReceived(bedId);
              applyBuildingState(data);
              showUndo(data.auditLogId, data.summary);
              await refreshPayments();
            } finally {
              setBusyBedId(null);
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
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, { status: 'FREE' });
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            setActionBusy(false);
          }
        }}
        onSavePermanent={async (bed, name, payDay) => {
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, {
              status: 'PERMANENT',
              name,
              payDay,
            });
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            setActionBusy(false);
          }
        }}
        onSaveDaily={async (bed, guestName, days) => {
          setActionBusy(true);
          try {
            const data = await api.updateBedStatus(bed.id, {
              status: 'DAILY',
              name: guestName,
              days,
            });
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            setActionBusy(false);
          }
        }}
        onMarkPaymentReceived={async (bed) => {
          setActionBusy(true);
          try {
            const data = await api.markPaymentReceived(bed.id);
            applyBuildingState(data);
            setSelectedBedInfo(null);
            showUndo(data.auditLogId, data.summary);
          } finally {
            setActionBusy(false);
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
          setActionBusy(true);
          try {
            const data = await api.addRoom(floorId, name, bedCount);
            applyBuildingState(data, floorId);
            setAddRoomOpen(false);
            showUndo(data.auditLogId, `Added ${name} (${bedCount} beds)`);
          } finally {
            setActionBusy(false);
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
          setActionBusy(true);
          try {
            const data = await api.updateRoom(roomId, { name, bedCount });
            applyBuildingState(data);
            setEditRoomInfo(null);
            showUndo(data.auditLogId, `Updated ${name}`);
          } finally {
            setActionBusy(false);
          }
        }}
        onMoveRoom={async (roomId, direction) => {
          setActionBusy(true);
          try {
            const data = await api.updateRoom(roomId, { direction });
            applyBuildingState(data);
            showUndo(data.auditLogId, `Moved room ${direction}`);
          } finally {
            setActionBusy(false);
          }
        }}
        onDeleteRoom={async (roomId) => {
          setActionBusy(true);
          try {
            const deletedName = editRoomObj?.name ?? 'room';
            const data = await api.deleteRoom(roomId);
            applyBuildingState(data);
            setEditRoomInfo(null);
            showUndo(data.auditLogId, `Deleted ${deletedName}`);
          } finally {
            setActionBusy(false);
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
          setActionBusy(true);
          try {
            const data = await api.addFloor(name);
            applyBuildingState(data, data.createdFloorId);
            setAddFloorOpen(false);
            showUndo(data.auditLogId, `Added ${name} floor`);
          } finally {
            setActionBusy(false);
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
          setActionBusy(true);
          try {
            const data = await api.updateFloor(floorId, { name });
            applyBuildingState(data, floorId);
            setEditFloorId(null);
            showUndo(data.auditLogId, `Renamed floor to ${name}`);
          } finally {
            setActionBusy(false);
          }
        }}
        onDeleteFloor={async (floorId) => {
          setActionBusy(true);
          try {
            const deletedName = editFloorObj?.name ?? 'floor';
            const data = await api.deleteFloor(floorId);
            applyBuildingState(data);
            setEditFloorId(null);
            showUndo(data.auditLogId, `Deleted ${deletedName} floor`);
          } finally {
            setActionBusy(false);
          }
        }}
      />

      {/* Notifications Sheet */}
      <NotificationsSheet
        open={notificationsOpen}
        notifications={notifications}
        lang={lang}
        busy={actionBusy}
        onClose={() => setNotificationsOpen(false)}
        onRunNow={async () => {
          setActionBusy(true);
          try {
            await api.runNotificationsNow();
            const nData = await api.getNotifications();
            setNotifications(nData.notifications);
          } finally {
            setActionBusy(false);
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
        onUndo={async () => {
          if (!toast) return;
          setActionBusy(true);
          try {
            const data = await api.undo(toast.logId);
            applyBuildingState(data);
            setToast(null);
            if (screen === 'payments') {
              await refreshPayments();
            }
          } finally {
            setActionBusy(false);
          }
        }}
      />
    </>
  );
}

export default App;
