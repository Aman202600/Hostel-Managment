import React, { useMemo, useState } from 'react';
import { Bed, Building, Floor, Room } from '../types';
import { Language, translate } from '../i18n/translations';
import { formatTodayIST } from '../utils/dates';
import { BedTile } from './BedTile';
import { BellIcon, ClockIcon, PinIcon, PlusIcon, SearchBedIcon } from './ui/Icons';

interface FloorMapScreenProps {
  building: Building;
  floors: Floor[];
  selectedFloorId: string;
  unreadNotifications: number;
  lang: Language;
  onSelectFloor: (floorId: string) => void;
  onToggleLang: () => void;
  onOpenPayments: () => void;
  onOpenNotifications: () => void;
  onSelectBed: (bed: Bed, room: Room) => void;
  onOpenAddRoom: () => void;
  onOpenEditRoom: (room: Room, index: number) => void;
  onOpenAddFloor: () => void;
  onOpenEditFloor: (floor: Floor) => void;
  onSignOut: () => void;
}

export const FloorMapScreen: React.FC<FloorMapScreenProps> = ({
  building,
  floors,
  selectedFloorId,
  unreadNotifications,
  lang,
  onSelectFloor,
  onToggleLang,
  onOpenPayments,
  onOpenNotifications,
  onSelectBed,
  onOpenAddRoom,
  onOpenEditRoom,
  onOpenAddFloor,
  onOpenEditFloor,
  onSignOut,
}) => {
  const [findFreeMode, setFindFreeMode] = useState(false);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  const activeFloor = useMemo(
    () => floors.find((f) => f.id === selectedFloorId) ?? floors[0] ?? null,
    [floors, selectedFloorId]
  );

  const floorFreeCount = (floor: Floor) =>
    floor.rooms.reduce(
      (sum, r) => sum + r.beds.filter((b) => b.status === 'FREE').length,
      0
    );

  const totals = useMemo(() => {
    let permanent = 0;
    let daily = 0;
    let free = 0;
    let unpaidInWindow = 0;

    for (const floor of floors) {
      for (const room of floor.rooms) {
        for (const bed of room.beds) {
          if (bed.status === 'PERMANENT') {
            permanent += 1;
            if (bed.paymentAlert) unpaidInWindow += 1;
          } else if (bed.status === 'DAILY') {
            daily += 1;
          } else {
            free += 1;
          }
        }
      }
    }

    return { permanent, daily, free, unpaidInWindow };
  }, [floors]);

  function handleToggleFindFree() {
    const next = !findFreeMode;
    setFindFreeMode(next);
    if (next && activeFloor && floorFreeCount(activeFloor) === 0) {
      const floorWithFree = floors.find((f) => floorFreeCount(f) > 0);
      if (floorWithFree) {
        onSelectFloor(floorWithFree.id);
      }
    }
  }

  // Group rooms into corridor rows:
  // Normal rooms (<= 8 beds) pair left/right on either side of corridor;
  // Wide rooms (> 8 beds) span full width.
  const layoutRows = useMemo(() => {
    if (!activeFloor) return [];
    type Row =
      | { kind: 'pair'; left: { room: Room; idx: number }; right: { room: Room; idx: number } | null }
      | { kind: 'full'; item: { room: Room; idx: number } };

    const rows: Row[] = [];
    let pendingLeft: { room: Room; idx: number } | null = null;

    activeFloor.rooms.forEach((room, idx) => {
      if (room.bedCount > 8) {
        if (pendingLeft) {
          rows.push({ kind: 'pair', left: pendingLeft, right: null });
          pendingLeft = null;
        }
        rows.push({ kind: 'full', item: { room, idx } });
      } else if (!pendingLeft) {
        pendingLeft = { room, idx };
      } else {
        rows.push({ kind: 'pair', left: pendingLeft, right: { room, idx } });
        pendingLeft = null;
      }
    });

    if (pendingLeft) {
      rows.push({ kind: 'pair', left: pendingLeft, right: null });
    }

    return rows;
  }, [activeFloor]);

  const renderRoomCard = (room: Room, idx: number, fullWidth = false) => {
    const freeInRoom = room.beds.filter((b) => b.status === 'FREE').length;
    return (
      <div
        key={room.id}
        className="flex flex-col justify-between rounded-card border-2 border-brand-outline bg-brand-card p-2.5 shadow-sm"
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onOpenEditRoom(room, idx)}
            className="min-h-[48px] rounded-tile px-2 text-left text-lg font-bold text-brand-ink underline decoration-2 underline-offset-4"
          >
            {room.name}
          </button>
          <span
            className={`rounded-pill px-2.5 py-1 text-sm font-bold ${
              freeInRoom > 0
                ? 'bg-emerald-100 text-status-freeText'
                : 'bg-slate-200 text-brand-ink'
            }`}
          >
            {freeInRoom > 0 ? t('freeCount', { n: freeInRoom }) : t('fullLabel')}
          </span>
        </div>

        <div className={`grid gap-2 ${fullWidth ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
          {room.beds.map((bed) => (
            <BedTile
              key={bed.id}
              bed={bed}
              roomName={room.name}
              dimmed={findFreeMode && bed.status !== 'FREE'}
              lang={lang}
              onSelect={(b) => onSelectBed(b, room)}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-brand-surface pb-24">
      {/* Header */}
      <header className="border-b-2 border-brand-border bg-brand-card px-3 py-3 sm:px-6">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-brand-ink">{building.name}</h1>
            <p className="text-base font-bold text-brand-muted">{formatTodayIST(lang)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenNotifications}
              aria-label={t('notifications')}
              className="relative flex min-h-[48px] min-w-[48px] items-center justify-center rounded-tile border-2 border-brand-outline bg-brand-surface text-brand-ink"
            >
              <BellIcon className="h-6 w-6" />
              {unreadNotifications > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-6 min-w-[24px] items-center justify-center rounded-full bg-alert-badge px-1 text-xs font-bold text-white">
                  {unreadNotifications}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={onToggleLang}
              aria-label={t('langSwitchLabel')}
              className="min-h-[48px] rounded-tile border-2 border-brand-outline bg-brand-surface px-3 text-base font-bold text-brand-ink"
            >
              {t('langSwitch')}
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[48px] rounded-tile border-2 border-brand-outline bg-brand-surface px-3 text-base font-bold text-brand-ink"
            >
              {t('signOut')}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-3 px-3 py-4 sm:px-6">
        {/* Floor tabs + Add floor */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {floors.map((floor) => {
            const selected = activeFloor?.id === floor.id;
            const free = floorFreeCount(floor);
            return (
              <button
                key={floor.id}
                type="button"
                onClick={() => onSelectFloor(floor.id)}
                className={`min-h-[52px] shrink-0 rounded-card border-2 px-4 text-lg font-bold ${
                  selected
                    ? 'border-brand-black bg-brand-black text-white'
                    : 'border-brand-outline bg-brand-card text-brand-ink'
                }`}
              >
                {floor.name} · {t('freeCount', { n: free })}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpenAddFloor}
            className="flex min-h-[52px] shrink-0 items-center gap-1.5 rounded-card border-2 border-dashed border-brand-outline bg-brand-card px-4 text-lg font-bold text-brand-ink"
          >
            <PlusIcon className="h-5 w-5" />
            <span>{t('addFloor')}</span>
          </button>
        </div>

        {/* Summary strip / legend */}
        <div className="grid grid-cols-3 gap-2" aria-label="Bed counts">
          <div className="flex min-h-[56px] items-center gap-2 rounded-card bg-status-permanentBg px-3 py-2 text-status-permanentText">
            <PinIcon className="h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-xl font-bold leading-none">{totals.permanent}</div>
              <div className="truncate text-sm font-bold">{t('permanent')}</div>
            </div>
          </div>

          <div className="flex min-h-[56px] items-center gap-2 rounded-card border-2 border-dashed border-status-dailyBorder bg-status-dailyBg px-3 py-2 text-status-dailyText">
            <ClockIcon className="h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-xl font-bold leading-none">{totals.daily}</div>
              <div className="truncate text-sm font-bold">{t('daily')}</div>
            </div>
          </div>

          <div className="flex min-h-[56px] items-center gap-2 rounded-card border-2 border-solid border-status-freeBorder bg-status-freeBg px-3 py-2 text-status-freeText">
            <PlusIcon className="h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <div className="text-xl font-bold leading-none">{totals.free}</div>
              <div className="truncate text-sm font-bold">{t('free')}</div>
            </div>
          </div>
        </div>

        {/* Payments bar */}
        <button
          type="button"
          onClick={onOpenPayments}
          className={`flex min-h-[60px] w-full items-center justify-between rounded-card px-4 text-left text-xl font-bold text-white shadow-sm ${
            totals.unpaidInWindow > 0 ? 'bg-alert-bannerBg' : 'bg-alert-okBg'
          }`}
        >
          <span>
            {totals.unpaidInWindow === 0
              ? t('allPaymentsUpToDate')
              : totals.unpaidInWindow === 1
                ? t('onePaymentToCollect')
                : t('paymentsToCollect', { n: totals.unpaidInWindow })}
          </span>
          <span aria-hidden="true" className="text-2xl">
            &rsaquo;
          </span>
        </button>

        {/* Find a free bed toggle + Edit floor */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={findFreeMode}
            onClick={handleToggleFindFree}
            className={`flex min-h-[56px] flex-1 items-center justify-center gap-2 rounded-card border-2 px-4 text-lg font-bold ${
              findFreeMode
                ? 'border-status-freeBorder bg-status-freeBorder text-white'
                : 'border-brand-outline bg-brand-card text-brand-ink'
            }`}
          >
            <SearchBedIcon className="h-5 w-5 shrink-0" />
            <span>{findFreeMode ? t('showingFreeBeds') : t('findAFreeBed')}</span>
          </button>

          {activeFloor && (
            <button
              type="button"
              onClick={() => onOpenEditFloor(activeFloor)}
              className="min-h-[56px] rounded-card border-2 border-brand-outline bg-brand-card px-4 text-base font-bold text-brand-ink"
            >
              {t('editFloor')}
            </button>
          )}
        </div>

        {findFreeMode && totals.free === 0 && (
          <div
            role="status"
            className="rounded-card border-2 border-alert-badge bg-amber-50 p-3 text-base font-bold text-brand-ink"
          >
            {t('noFreeBedsAnywhere')}
          </div>
        )}

        {/* Bird's-eye floor plan */}
        {activeFloor && (
          <section
            aria-label={`${activeFloor.name} floor plan`}
            className="rounded-card border-[3px] border-brand-outline bg-white p-2.5 shadow-sm sm:p-4"
          >
            {/* Stairs & Toilets top bar */}
            <div className="mb-3 grid grid-cols-2 gap-2">
              <div className="flex min-h-[48px] items-center justify-center rounded-tile border-2 border-brand-border bg-brand-corridor px-3 text-base font-bold text-brand-ink">
                {t('stairs')}
              </div>
              <div className="flex min-h-[48px] items-center justify-center rounded-tile border-2 border-brand-border bg-brand-corridor px-3 text-base font-bold text-brand-ink">
                {t('toilets')}
              </div>
            </div>

            {/* Two-column rooms flanking central corridor */}
            <div className="space-y-3">
              {layoutRows.map((row, rIdx) => {
                if (row.kind === 'full') {
                  return (
                    <div key={`full-${row.item.room.id}`}>
                      {renderRoomCard(row.item.room, row.item.idx, true)}
                    </div>
                  );
                }

                return (
                  <div
                    key={`row-${rIdx}`}
                    className="grid grid-cols-[minmax(0,1fr)_22px_minmax(0,1fr)] items-stretch gap-1.5 sm:grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)] sm:gap-2.5"
                  >
                    {renderRoomCard(row.left.room, row.left.idx)}

                    <div
                      aria-hidden="true"
                      className="flex items-center justify-center rounded-tile bg-brand-corridor"
                    >
                      {rIdx === 0 && (
                        <span className="-rotate-90 whitespace-nowrap text-xs font-bold uppercase tracking-widest text-brand-muted">
                          {t('corridor')}
                        </span>
                      )}
                    </div>

                    {row.right ? (
                      renderRoomCard(row.right.room, row.right.idx)
                    ) : (
                      <button
                        type="button"
                        onClick={onOpenAddRoom}
                        className="flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-brand-outline bg-brand-surface p-3 text-center text-lg font-bold text-brand-ink"
                      >
                        <PlusIcon className="h-8 w-8" />
                        <span>{t('addRoom')}</span>
                      </button>
                    )}
                  </div>
                );
              })}

              {/* Add room tile when rooms end on a full row or even pair */}
              {(layoutRows.length === 0 ||
                layoutRows[layoutRows.length - 1].kind === 'full' ||
                (layoutRows[layoutRows.length - 1].kind === 'pair' &&
                  (layoutRows[layoutRows.length - 1] as { kind: 'pair'; right: unknown }).right !==
                    null)) && (
                <button
                  type="button"
                  onClick={onOpenAddRoom}
                  className="flex min-h-[72px] w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-brand-outline bg-brand-surface p-4 text-xl font-bold text-brand-ink"
                >
                  <PlusIcon className="h-7 w-7" />
                  <span>{t('addRoom')}</span>
                </button>
              )}
            </div>

            {/* Main entrance bar at the bottom */}
            <div className="mt-3 flex min-h-[48px] items-center justify-center rounded-tile border-2 border-brand-outline bg-brand-black px-4 text-base font-bold uppercase tracking-wider text-white">
              {t('mainEntrance')}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
