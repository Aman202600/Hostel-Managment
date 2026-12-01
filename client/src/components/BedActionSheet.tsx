import React, { useEffect, useState } from 'react';
import { Bed, Room } from '../types';
import { Language, translate } from '../i18n/translations';
import { addDaysToTodayIST, formatOrdinal, formatShortCalendarDate } from '../utils/dates';
import { BottomSheet, Stepper } from './ui/Primitives';
import { CheckIcon, ClockIcon, PinIcon, PlusIcon } from './ui/Icons';

interface BedActionSheetProps {
  open: boolean;
  bed: Bed | null;
  room: Room | null;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onSetFree: (bed: Bed) => Promise<void>;
  onSavePermanent: (bed: Bed, name: string, payDay: number) => Promise<void>;
  onSaveDaily: (bed: Bed, guestName: string, days: number) => Promise<void>;
  onMarkPaymentReceived: (bed: Bed) => Promise<void>;
}

type SheetView = 'menu' | 'resident-form' | 'daily-duration';

export const BedActionSheet: React.FC<BedActionSheetProps> = ({
  open,
  bed,
  room,
  lang,
  busy,
  onClose,
  onSetFree,
  onSavePermanent,
  onSaveDaily,
  onMarkPaymentReceived,
}) => {
  const [view, setView] = useState<SheetView>('menu');
  const [residentName, setResidentName] = useState('');
  const [payDay, setPayDay] = useState(5);
  const [nameError, setNameError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (open && bed) {
      setView('menu');
      setResidentName(bed.residentName ?? '');
      setPayDay(bed.payDay ?? 5);
      setGuestName(bed.guestName ?? '');
      setNameError(null);
      setActionError(null);
    }
  }, [open, bed]);

  if (!bed || !room) return null;

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  const title = t('bedTitle', { room: room.name, number: bed.number });

  const dueSummaryText = () => {
    if (!bed.dueDate) return '';
    const dateLabel = formatShortCalendarDate(bed.dueDate, lang);
    if (bed.paid) {
      return `${t('paid')} · ${t('dueOnDate', { date: dateLabel })}`;
    }
    const days = bed.daysUntilDue ?? 0;
    const timing =
      days < 0
        ? t('overdueBy', { n: Math.abs(days) })
        : days === 0
          ? t('dueToday')
          : days === 1
            ? t('dueTomorrow')
            : t('dueInDays', { n: days });
    return `${t('notPaid')} · ${timing} (${dateLabel})`;
  };

  async function handleResidentSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!bed) return;
    if (!residentName.trim()) {
      setNameError(t('residentNameError'));
      return;
    }
    setNameError(null);
    setActionError(null);
    try {
      await onSavePermanent(bed, residentName.trim(), payDay);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not save resident.');
    }
  }

  async function handleDailyPick(days: number) {
    if (!bed) return;
    setActionError(null);
    try {
      await onSaveDaily(bed, guestName.trim(), days);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not assign daily guest.');
    }
  }

  async function handleFree() {
    if (!bed) return;
    setActionError(null);
    try {
      await onSetFree(bed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not free bed.');
    }
  }

  async function handlePaid() {
    if (!bed) return;
    setActionError(null);
    try {
      await onMarkPaymentReceived(bed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not record payment.');
    }
  }

  const nowCardClasses =
    bed.status === 'PERMANENT'
      ? 'bg-status-permanentBg text-status-permanentText border-2 border-status-permanentBg'
      : bed.status === 'DAILY'
        ? 'bg-status-dailyBg text-status-dailyText border-2 border-dashed border-status-dailyBorder'
        : 'bg-status-freeBg text-status-freeText border-2 border-solid border-status-freeBorder';

  const durationOptions = [
    { days: 1, label: t('oneDay') },
    { days: 2, label: t('twoDays') },
    { days: 3, label: t('threeDays') },
    { days: 7, label: t('oneWeek') },
  ];

  return (
    <BottomSheet open={open} title={title} closeLabel={t('close')} onClose={onClose}>
      {view === 'menu' && (
        <div className="space-y-4">
          {/* Now status block */}
          <div className={`rounded-card p-4 ${nowCardClasses}`}>
            <div className="flex items-center gap-2 text-base font-bold uppercase tracking-wide opacity-90">
              {bed.status === 'PERMANENT' ? (
                <PinIcon className="h-5 w-5" />
              ) : bed.status === 'DAILY' ? (
                <ClockIcon className="h-5 w-5" />
              ) : (
                <PlusIcon className="h-5 w-5" />
              )}
              <span>
                {t('nowLabel')}:{' '}
                {bed.status === 'PERMANENT'
                  ? t('permanent')
                  : bed.status === 'DAILY'
                    ? t('dailyGuest')
                    : t('free')}
              </span>
            </div>

            {bed.status === 'PERMANENT' && bed.residentName && (
              <div className="mt-1 text-2xl font-bold">{bed.residentName}</div>
            )}

            {bed.status === 'DAILY' && (
              <div className="mt-1 space-y-0.5">
                <div className="text-2xl font-bold">{bed.guestName || t('dailyGuest')}</div>
                {bed.checkOutDate && (
                  <div className="text-base font-bold">
                    {t('stayUntil', { date: formatShortCalendarDate(bed.checkOutDate, lang) })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Payment card for PERMANENT bed */}
          {bed.status === 'PERMANENT' && bed.payDay && (
            <div className="space-y-3 rounded-card border-2 border-brand-outline bg-brand-surface p-4">
              <div className="text-lg font-bold text-brand-ink">
                {t('paysOnDay', { ordinal: formatOrdinal(bed.payDay, lang) })}
              </div>
              <div
                className={`text-base font-bold ${
                  bed.paid ? 'text-status-freeText' : 'text-alert-badge'
                }`}
              >
                {dueSummaryText()}
              </div>
              {!bed.paid && (
                <button
                  type="button"
                  onClick={handlePaid}
                  disabled={busy}
                  className="flex min-h-[60px] w-full items-center justify-center gap-2 rounded-card bg-alert-okBg px-5 text-xl font-bold text-white disabled:opacity-60"
                >
                  <CheckIcon className="h-6 w-6" />
                  <span>{t('paymentReceived')}</span>
                </button>
              )}
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {actionError}
            </div>
          )}

          {/* Three 68px action buttons */}
          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={() => setView('resident-form')}
              disabled={busy}
              className="flex min-h-[68px] w-full items-center justify-between rounded-card border-2 border-status-permanentBg bg-status-permanentBg px-5 text-xl font-bold text-status-permanentText"
            >
              <span>
                {bed.status === 'PERMANENT' ? t('editNameAndPayDay') : t('permanent')}
              </span>
              <PinIcon className="h-6 w-6 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setView('daily-duration')}
              disabled={busy}
              className="flex min-h-[68px] w-full items-center justify-between rounded-card border-2 border-dashed border-status-dailyBorder bg-status-dailyBg px-5 text-xl font-bold text-status-dailyText"
            >
              <span>{t('dailyGuest')}</span>
              <ClockIcon className="h-6 w-6 shrink-0" />
            </button>

            <button
              type="button"
              onClick={handleFree}
              disabled={busy || bed.status === 'FREE'}
              className="flex min-h-[68px] w-full items-center justify-between rounded-card border-2 border-solid border-status-freeBorder bg-status-freeBg px-5 text-xl font-bold text-status-freeText disabled:opacity-50"
            >
              <span>{t('freeTheBed')}</span>
              <PlusIcon className="h-6 w-6 shrink-0" />
            </button>
          </div>
        </div>
      )}

      {view === 'resident-form' && (
        <form onSubmit={handleResidentSubmit} className="space-y-5" noValidate>
          <div>
            <label htmlFor="resident-name-input" className="mb-1.5 block text-lg font-bold text-brand-ink">
              {t('residentNameLabel')}
            </label>
            <input
              id="resident-name-input"
              type="text"
              value={residentName}
              onChange={(e) => {
                setResidentName(e.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder={t('residentNamePlaceholder')}
              className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-xl text-brand-ink"
              autoFocus
            />
            {nameError && (
              <p role="alert" className="mt-1.5 text-base font-bold text-alert-dangerBg">
                {nameError}
              </p>
            )}
          </div>

          <Stepper
            label={t('payDayLabel')}
            value={payDay}
            min={1}
            max={28}
            onChange={setPayDay}
            formatValue={(v) => formatOrdinal(v, lang)}
            helperText={t('payDayHelper')}
          />

          {actionError && (
            <div
              role="alert"
              className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {actionError}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={() => setView('menu')}
              disabled={busy}
              className="min-h-[60px] flex-1 rounded-card border-2 border-brand-outline bg-brand-surface px-4 text-xl font-bold text-brand-ink"
            >
              {t('back')}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[68px] flex-[2] rounded-card bg-status-permanentBg px-5 text-xl font-bold text-white disabled:opacity-60"
            >
              {t('saveResident')}
            </button>
          </div>
        </form>
      )}

      {view === 'daily-duration' && (
        <div className="space-y-4">
          <h3 className="text-2xl font-bold text-brand-ink">{t('stayForHowLong')}</h3>

          <div>
            <label htmlFor="daily-guest-name" className="mb-1.5 block text-base font-bold text-brand-ink">
              {t('guestNameOptional')}
            </label>
            <input
              id="daily-guest-name"
              type="text"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder={t('dailyGuest')}
              className="min-h-[60px] w-full rounded-tile border-2 border-brand-outline bg-white px-4 text-lg text-brand-ink"
            />
          </div>

          {actionError && (
            <div
              role="alert"
              className="rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
            >
              {actionError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            {durationOptions.map((opt) => {
              const endKey = addDaysToTodayIST(opt.days);
              const endFormatted = formatShortCalendarDate(endKey, lang);
              return (
                <button
                  key={opt.days}
                  type="button"
                  disabled={busy}
                  onClick={() => handleDailyPick(opt.days)}
                  className="flex min-h-[68px] w-full items-center justify-between rounded-card border-2 border-dashed border-status-dailyBorder bg-status-dailyBg px-5 text-left text-status-dailyText disabled:opacity-60"
                >
                  <span className="text-xl font-bold">{opt.label}</span>
                  <span className="text-base font-bold">{t('untilDate', { date: endFormatted })}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setView('menu')}
            disabled={busy}
            className="min-h-[56px] w-full rounded-card border-2 border-brand-outline bg-brand-surface px-4 text-lg font-bold text-brand-ink"
          >
            {t('back')}
          </button>
        </div>
      )}
    </BottomSheet>
  );
};
