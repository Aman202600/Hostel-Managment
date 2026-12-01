import React, { useMemo, useState } from 'react';
import { Language, translate } from '../i18n/translations';
import { defaultFloorName, defaultRoomName } from '../utils/dates';
import { Stepper } from './ui/Primitives';
import { BedTile } from './BedTile';
import { Bed } from '../types';

interface SetupWizardProps {
  lang: Language;
  onToggleLang: () => void;
  onSignOut: () => void;
  onFinishSetup: (payload: {
    hostelName: string;
    floors: Array<{ name: string; rooms: Array<{ name: string; bedCount: number }> }>;
  }) => Promise<void>;
  onLoadDemo: () => Promise<void>;
}

export const SetupWizard: React.FC<SetupWizardProps> = ({
  lang,
  onToggleLang,
  onSignOut,
  onFinishSetup,
  onLoadDemo,
}) => {
  const [hostelName, setHostelName] = useState('');
  const [hostelError, setHostelError] = useState<string | null>(null);
  const [floorCount, setFloorCount] = useState(3);
  const [roomsPerFloor, setRoomsPerFloor] = useState<number[]>(Array(10).fill(6));
  const [defaultBeds, setDefaultBeds] = useState(4);
  const [differentBeds, setDifferentBeds] = useState(false);
  const [customBeds, setCustomBeds] = useState<Record<string, number>>({});
  const [stepIndex, setStepIndex] = useState(0);
  const [previewFloorIdx, setPreviewFloorIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  // Dynamic step sequence:
  // 0: hostel name
  // 1: floor count
  // 2 .. 2 + floorCount - 1: rooms on each floor
  // 2 + floorCount: default beds + differentBeds checkbox
  // (if differentBeds): per-room beds screen
  // last: preview
  const steps = useMemo(() => {
    const list: Array<
      | { kind: 'hostelName' }
      | { kind: 'floorCount' }
      | { kind: 'floorRooms'; floorIdx: number }
      | { kind: 'bedsCount' }
      | { kind: 'customBeds' }
      | { kind: 'preview' }
    > = [{ kind: 'hostelName' }, { kind: 'floorCount' }];

    for (let i = 0; i < floorCount; i++) {
      list.push({ kind: 'floorRooms', floorIdx: i });
    }
    list.push({ kind: 'bedsCount' });
    if (differentBeds) {
      list.push({ kind: 'customBeds' });
    }
    list.push({ kind: 'preview' });
    return list;
  }, [floorCount, differentBeds]);

  const safeStepIdx = Math.min(stepIndex, steps.length - 1);
  const currentStep = steps[safeStepIdx];

  const generatedFloors = useMemo(() => {
    return Array.from({ length: floorCount }, (_, fi) => {
      const count = roomsPerFloor[fi] ?? 6;
      const rooms = Array.from({ length: count }, (__, ri) => {
        const key = `${fi}-${ri}`;
        const bedCount = differentBeds ? (customBeds[key] ?? defaultBeds) : defaultBeds;
        return {
          name: defaultRoomName(fi, ri),
          bedCount,
        };
      });
      return {
        name: defaultFloorName(fi),
        rooms,
      };
    });
  }, [floorCount, roomsPerFloor, defaultBeds, differentBeds, customBeds]);

  function handleNext() {
    if (currentStep.kind === 'hostelName') {
      if (!hostelName.trim()) {
        setHostelError(t('wizardHostelError'));
        return;
      }
      setHostelError(null);
    }
    setStepIndex((idx) => Math.min(steps.length - 1, idx + 1));
  }

  function handleBack() {
    setHostelError(null);
    setStepIndex((idx) => Math.max(0, idx - 1));
  }

  async function handleFinish() {
    setSubmitError(null);
    setBusy(true);
    try {
      await onFinishSetup({
        hostelName: hostelName.trim(),
        floors: generatedFloors,
      });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not save hostel.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDemo() {
    setSubmitError(null);
    setBusy(true);
    try {
      await onLoadDemo();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not load demo data.');
    } finally {
      setBusy(false);
    }
  }

  const activePreviewFloor = generatedFloors[Math.min(previewFloorIdx, generatedFloors.length - 1)];

  return (
    <div className="min-h-screen bg-brand-surface px-4 py-5">
      <div className="mx-auto max-w-lg space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[48px] rounded-tile border-2 border-brand-outline bg-brand-card px-4 text-base font-bold text-brand-ink"
          >
            {t('signOut')}
          </button>
          <button
            type="button"
            onClick={onToggleLang}
            aria-label={t('langSwitchLabel')}
            className="min-h-[48px] rounded-tile border-2 border-brand-outline bg-brand-card px-4 text-base font-bold text-brand-ink"
          >
            {t('langSwitch')}
          </button>
        </div>

        {/* Progress dots */}
        <div className="flex items-center justify-center gap-2 py-1" aria-label={`Step ${safeStepIdx + 1} of ${steps.length}`}>
          {steps.map((_, idx) => (
            <span
              key={idx}
              className={`h-3.5 rounded-full transition-all ${
                idx === safeStepIdx
                  ? 'w-8 bg-brand-black'
                  : idx < safeStepIdx
                    ? 'w-3.5 bg-status-freeBorder'
                    : 'w-3.5 bg-brand-border'
              }`}
            />
          ))}
        </div>

        <div className="rounded-card border-2 border-brand-outline bg-brand-card p-6 shadow-sm">
          {currentStep.kind === 'hostelName' && (
            <div className="space-y-5">
              <label htmlFor="wizard-hostel-name" className="block text-2xl font-bold text-brand-ink">
                {t('wizardHostelQuestion')}
              </label>
              <input
                id="wizard-hostel-name"
                type="text"
                value={hostelName}
                onChange={(e) => {
                  setHostelName(e.target.value);
                  if (hostelError) setHostelError(null);
                }}
                placeholder={t('wizardHostelPlaceholder')}
                className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
              />
              {hostelError && (
                <p role="alert" className="text-base font-bold text-alert-dangerBg">
                  {hostelError}
                </p>
              )}

              <div className="border-t border-brand-border pt-4">
                <button
                  type="button"
                  onClick={handleDemo}
                  disabled={busy}
                  className="min-h-[56px] w-full rounded-tile border-2 border-brand-outline bg-brand-surface px-4 text-lg font-bold text-brand-ink"
                >
                  {t('loadDemoData')}
                </button>
              </div>
            </div>
          )}

          {currentStep.kind === 'floorCount' && (
            <div className="space-y-5">
              <h2 className="text-2xl font-bold text-brand-ink">{t('wizardFloorsQuestion')}</h2>
              <Stepper
                label={t('wizardFloorsQuestion')}
                value={floorCount}
                min={1}
                max={10}
                onChange={setFloorCount}
              />
            </div>
          )}

          {currentStep.kind === 'floorRooms' && (
            <div className="space-y-5">
              <h2 className="text-2xl font-bold text-brand-ink">
                {t('wizardFloorRoomsQuestion', {
                  n: currentStep.floorIdx + 1,
                  name: defaultFloorName(currentStep.floorIdx),
                })}
              </h2>
              <Stepper
                label={defaultFloorName(currentStep.floorIdx)}
                value={roomsPerFloor[currentStep.floorIdx] ?? 6}
                min={1}
                max={20}
                onChange={(val) => {
                  const copy = [...roomsPerFloor];
                  copy[currentStep.floorIdx] = val;
                  setRoomsPerFloor(copy);
                }}
              />
            </div>
          )}

          {currentStep.kind === 'bedsCount' && (
            <div className="space-y-5">
              <h2 className="text-2xl font-bold text-brand-ink">{t('wizardBedsQuestion')}</h2>
              <Stepper
                label={t('numberOfBedsLabel')}
                value={defaultBeds}
                min={1}
                max={30}
                onChange={setDefaultBeds}
              />
              <label className="flex min-h-[56px] cursor-pointer items-center gap-3 rounded-tile border-2 border-brand-border bg-brand-surface px-4 py-3">
                <input
                  type="checkbox"
                  checked={differentBeds}
                  onChange={(e) => setDifferentBeds(e.target.checked)}
                  className="h-6 w-6 accent-brand-black"
                />
                <span className="text-lg font-bold text-brand-ink">{t('wizardDifferentBeds')}</span>
              </label>
            </div>
          )}

          {currentStep.kind === 'customBeds' && (
            <div className="space-y-4">
              <h2 className="text-2xl font-bold text-brand-ink">{t('wizardEachRoomBedsTitle')}</h2>
              <div className="max-h-[52vh] space-y-5 overflow-y-auto pr-1">
                {generatedFloors.map((floor, fi) => (
                  <div key={fi} className="space-y-3">
                    <h3 className="text-xl font-bold text-brand-ink">{floor.name}</h3>
                    {floor.rooms.map((room, ri) => {
                      const key = `${fi}-${ri}`;
                      return (
                        <Stepper
                          key={key}
                          label={room.name}
                          value={customBeds[key] ?? defaultBeds}
                          min={1}
                          max={30}
                          onChange={(val) => setCustomBeds((prev) => ({ ...prev, [key]: val }))}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}

          {currentStep.kind === 'preview' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-2xl font-bold text-brand-ink">{t('wizardPreviewTitle')}</h2>
                <p className="text-base text-brand-muted">
                  {hostelName} — {t('wizardPreviewSubtitle')}
                </p>
              </div>

              <div className="flex gap-2 overflow-x-auto pb-1">
                {generatedFloors.map((floor, idx) => (
                  <button
                    key={floor.name}
                    type="button"
                    onClick={() => setPreviewFloorIdx(idx)}
                    className={`min-h-[48px] shrink-0 rounded-tile border-2 px-4 text-base font-bold ${
                      idx === previewFloorIdx
                        ? 'border-brand-black bg-brand-black text-white'
                        : 'border-brand-outline bg-white text-brand-ink'
                    }`}
                  >
                    {floor.name}
                  </button>
                ))}
              </div>

              {activePreviewFloor && (
                <div className="rounded-card border-2 border-brand-outline bg-brand-surface p-3">
                  <div className="grid grid-cols-2 gap-3">
                    {activePreviewFloor.rooms.map((room) => {
                      const previewBeds: Bed[] = Array.from({ length: room.bedCount }, (_, bi) => ({
                        id: `${room.name}-${bi + 1}`,
                        roomId: room.name,
                        floorId: activePreviewFloor.name,
                        buildingId: 'preview',
                        number: bi + 1,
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
                      return (
                        <div
                          key={room.name}
                          className={`rounded-card border-2 border-brand-outline bg-white p-2.5 ${
                            room.bedCount > 8 ? 'col-span-2' : ''
                          }`}
                        >
                          <div className="mb-2 flex items-center justify-between text-base font-bold">
                            <span>{room.name}</span>
                            <span className="text-status-freeText">
                              {t('freeCount', { n: room.bedCount })}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {previewBeds.map((b) => (
                              <BedTile
                                key={b.id}
                                bed={b}
                                roomName={room.name}
                                lang={lang}
                                interactive={false}
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="mt-4 rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {submitError}
            </div>
          )}

          <div className="mt-6 flex items-center gap-3">
            {safeStepIdx > 0 && (
              <button
                type="button"
                onClick={handleBack}
                disabled={busy}
                className="min-h-[60px] flex-1 rounded-card border-2 border-brand-outline bg-brand-surface px-4 text-xl font-bold text-brand-ink"
              >
                {t('back')}
              </button>
            )}

            {currentStep.kind !== 'preview' ? (
              <button
                type="button"
                onClick={handleNext}
                className="min-h-[60px] flex-[2] rounded-card bg-brand-black px-6 text-xl font-bold text-white"
              >
                {t('next')}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                disabled={busy}
                className="min-h-[68px] flex-[2] rounded-card bg-status-freeBorder px-6 text-xl font-bold text-white disabled:opacity-60"
              >
                {t('wizardFinish')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
