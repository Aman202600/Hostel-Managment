import React, { useEffect, useState } from 'react';
import { Floor } from '../types';
import { Language, translate } from '../i18n/translations';
import { defaultFloorName } from '../utils/dates';
import { BottomSheet } from './ui/Primitives';

interface AddFloorSheetProps {
  open: boolean;
  nextOrder: number;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onCreateFloor: (name: string) => Promise<void>;
}

export const AddFloorSheet: React.FC<AddFloorSheetProps> = ({
  open,
  nextOrder,
  lang,
  busy,
  onClose,
  onCreateFloor,
}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  useEffect(() => {
    if (open) {
      setName(defaultFloorName(nextOrder));
      setError(null);
    }
  }, [open, nextOrder]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter a floor name.');
      return;
    }
    setError(null);
    try {
      await onCreateFloor(name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add floor.');
    }
  }

  return (
    <BottomSheet open={open} title={t('addFloorTitle')} closeLabel={t('close')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <div>
          <label htmlFor="add-floor-name" className="mb-1.5 block text-lg font-bold text-brand-ink">
            {t('floorNameLabel')}
          </label>
          <input
            id="add-floor-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
          />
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
          {t('createFloor')}
        </button>
      </form>
    </BottomSheet>
  );
};

interface EditFloorSheetProps {
  open: boolean;
  floor: Floor | null;
  canDeleteFloor: boolean;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onRenameFloor: (floorId: string, name: string) => Promise<void>;
  onDeleteFloor: (floorId: string) => Promise<void>;
}

export const EditFloorSheet: React.FC<EditFloorSheetProps> = ({
  open,
  floor,
  canDeleteFloor,
  lang,
  busy,
  onClose,
  onRenameFloor,
  onDeleteFloor,
}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  useEffect(() => {
    if (open && floor) {
      setName(floor.name);
      setError(null);
      setConfirmDelete(false);
    }
  }, [open, floor]);

  if (!floor) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!floor) return;
    if (!name.trim()) {
      setError('Enter a floor name.');
      return;
    }
    setError(null);
    try {
      await onRenameFloor(floor.id, name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename floor.');
    }
  }

  function handleStartDelete() {
    if (!floor) return;
    const hasOccupied = floor.rooms.some((r) => r.beds.some((b) => b.status !== 'FREE'));
    if (hasOccupied) {
      setError('This floor still has people in it. Free all beds first.');
      return;
    }
    setError(null);
    setConfirmDelete(true);
  }

  async function handleConfirmDelete() {
    if (!floor) return;
    try {
      await onDeleteFloor(floor.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete floor.');
      setConfirmDelete(false);
    }
  }

  return (
    <BottomSheet open={open} title={t('editFloorTitle')} subtitle={floor.name} closeLabel={t('close')} onClose={onClose}>
      {!confirmDelete ? (
        <form onSubmit={handleSubmit} className="space-y-5" noValidate>
          <div>
            <label htmlFor="edit-floor-name" className="mb-1.5 block text-lg font-bold text-brand-ink">
              {t('floorNameLabel')}
            </label>
            <input
              id="edit-floor-name"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
            />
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

          {canDeleteFloor && (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartDelete}
              className="min-h-[56px] w-full rounded-card border-2 border-alert-dangerBg bg-white px-6 text-lg font-bold text-alert-dangerBg"
            >
              {t('deleteFloor')}
            </button>
          )}
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-xl font-bold text-brand-ink">
            {t('deleteFloorConfirm', { name: floor.name })}
          </p>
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
