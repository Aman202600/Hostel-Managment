import React, { useEffect, useState } from 'react';
import { Bed, Floor, Room } from '../types';
import { Language, translate } from '../i18n/translations';
import { nextFreeRoomName } from '../utils/dates';
import { BottomSheet, Stepper } from './ui/Primitives';
import { BedTile } from './BedTile';

interface AddRoomSheetProps {
  open: boolean;
  floor: Floor | null;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onCreateRoom: (floorId: string, name: string, bedCount: number) => Promise<void>;
}

export const AddRoomSheet: React.FC<AddRoomSheetProps> = ({
  open,
  floor,
  lang,
  busy,
  onClose,
  onCreateRoom,
}) => {
  const [name, setName] = useState('');
  const [bedCount, setBedCount] = useState(4);
  const [error, setError] = useState<string | null>(null);

  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  useEffect(() => {
    if (open && floor) {
      setName(nextFreeRoomName(floor.order, floor.rooms.map((r) => r.name)));
      setBedCount(4);
      setError(null);
    }
  }, [open, floor]);

  if (!floor) return null;

  const previewBeds: Bed[] = Array.from({ length: bedCount }, (_, idx) => ({
    id: `preview-${idx + 1}`,
    roomId: 'preview',
    floorId: floor.id,
    buildingId: floor.buildingId,
    number: idx + 1,
    status: 'FREE',
    residentName: null,
    payDay: null,
    dueDate: null,
    paid: false,
    guestName: null,
    checkOutDate: null,
    paymentAlert: false,
    daysUntilDue: null,
  }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!floor) return;
    if (!name.trim()) {
      setError('Enter a room name.');
      return;
    }
    setError(null);
    try {
      await onCreateRoom(floor.id, name.trim(), bedCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create room.');
    }
  }

  return (
    <BottomSheet open={open} title={t('addRoomTitle')} subtitle={floor.name} closeLabel={t('close')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div>
          <label htmlFor="add-room-name" className="mb-1.5 block text-lg font-bold text-brand-ink">
            {t('roomNameLabel')}
          </label>
          <input
            id="add-room-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
          />
        </div>

        <Stepper
          label={t('numberOfBedsLabel')}
          value={bedCount}
          min={1}
          max={30}
          onChange={setBedCount}
        />

        <div>
          <div className="mb-2 text-base font-bold text-brand-muted">{t('livePreviewLabel')}</div>
          <div className="grid grid-cols-2 gap-2 rounded-card border-2 border-brand-border bg-brand-surface p-3 sm:grid-cols-3">
            {previewBeds.map((b) => (
              <BedTile
                key={b.id}
                bed={b}
                roomName={name || 'Room'}
                lang={lang}
                interactive={false}
              />
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="min-h-[68px] w-full rounded-card bg-brand-black px-6 text-xl font-bold text-white disabled:opacity-60"
        >
          {t('createRoom')}
        </button>
      </form>
    </BottomSheet>
  );
};

interface EditRoomSheetProps {
  open: boolean;
  room: Room | null;
  roomIndex: number;
  totalRooms: number;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onSaveRoom: (roomId: string, name: string, bedCount: number) => Promise<void>;
  onMoveRoom: (roomId: string, direction: 'up' | 'down') => Promise<void>;
  onDeleteRoom: (roomId: string) => Promise<void>;
}

export const EditRoomSheet: React.FC<EditRoomSheetProps> = ({
  open,
  room,
  roomIndex,
  totalRooms,
  lang,
  busy,
  onClose,
  onSaveRoom,
  onMoveRoom,
  onDeleteRoom,
}) => {
  const [name, setName] = useState('');
  const [bedCount, setBedCount] = useState(4);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  useEffect(() => {
    if (open && room) {
      setName(room.name);
      setBedCount(room.bedCount);
      setError(null);
      setConfirmDelete(false);
    }
  }, [open, room]);

  if (!room) return null;

  function handleBedCountChange(nextCount: number) {
    if (!room) return;
    if (nextCount < room.bedCount) {
      const blockedBed = room.beds.find((b) => b.number > nextCount && b.status !== 'FREE');
      if (blockedBed) {
        setError(`Bed ${blockedBed.number} has someone in it. Free it first.`);
        return;
      }
    }
    setError(null);
    setBedCount(nextCount);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!room) return;
    if (!name.trim()) {
      setError('Enter a room name.');
      return;
    }
    setError(null);
    try {
      await onSaveRoom(room.id, name.trim(), bedCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update room.');
    }
  }

  function handleStartDelete() {
    if (!room) return;
    const hasOccupied = room.beds.some((b) => b.status !== 'FREE');
    if (hasOccupied) {
      setError('This room still has people in it.');
      return;
    }
    setError(null);
    setConfirmDelete(true);
  }

  async function handleConfirmDelete() {
    if (!room) return;
    setError(null);
    try {
      await onDeleteRoom(room.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete room.');
      setConfirmDelete(false);
    }
  }

  return (
    <BottomSheet open={open} title={t('editRoomTitle')} subtitle={room.name} closeLabel={t('close')} onClose={onClose}>
      {!confirmDelete ? (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div>
            <label htmlFor="edit-room-name" className="mb-1.5 block text-lg font-bold text-brand-ink">
              {t('roomNameLabel')}
            </label>
            <input
              id="edit-room-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
            />
          </div>

          <Stepper
            label={t('numberOfBedsLabel')}
            value={bedCount}
            min={1}
            max={30}
            onChange={handleBedCountChange}
          />

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy || roomIndex <= 0}
              onClick={() => onMoveRoom(room.id, 'up')}
              className="min-h-[56px] rounded-tile border-2 border-brand-outline bg-brand-surface px-4 text-lg font-bold text-brand-ink disabled:opacity-40"
            >
              {t('moveUp')}
            </button>
            <button
              type="button"
              disabled={busy || roomIndex >= totalRooms - 1}
              onClick={() => onMoveRoom(room.id, 'down')}
              className="min-h-[56px] rounded-tile border-2 border-brand-outline bg-brand-surface px-4 text-lg font-bold text-brand-ink disabled:opacity-40"
            >
              {t('moveDown')}
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-[68px] w-full rounded-card bg-brand-black px-6 text-xl font-bold text-white disabled:opacity-60"
          >
            {t('saveChanges')}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleStartDelete}
            className="min-h-[56px] w-full rounded-card border-2 border-alert-dangerBg bg-white px-6 text-lg font-bold text-alert-dangerBg"
          >
            {t('deleteRoom')}
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-xl font-bold text-brand-ink">
            {t('deleteRoomConfirm', { name: room.name })}
          </p>
          {error && (
            <div
              role="alert"
              className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {error}
            </div>
          )}
          <div className="space-y-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirmDelete}
              className="min-h-[68px] w-full rounded-card bg-alert-dangerBg px-6 text-xl font-bold text-white"
            >
              {t('yesDelete')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
              className="min-h-[60px] w-full rounded-card border-2 border-brand-outline bg-brand-surface px-6 text-xl font-bold text-brand-ink"
            >
              {t('noKeepIt')}
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
