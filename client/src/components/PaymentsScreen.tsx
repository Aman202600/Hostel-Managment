import React, { useState } from 'react';
import { PaymentDueItem } from '../types';
import { Language, translate } from '../i18n/translations';
import { formatShortCalendarDate } from '../utils/dates';
import { BackIcon, CheckIcon } from './ui/Icons';

interface PaymentsScreenProps {
  items: PaymentDueItem[];
  loading: boolean;
  error: string | null;
  busyBedId: string | null;
  lang: Language;
  onBack: () => void;
  onRetry: () => void;
  onMarkPaid: (bedId: string) => Promise<void>;
}

export const PaymentsScreen: React.FC<PaymentsScreenProps> = ({
  items,
  loading,
  error,
  busyBedId,
  lang,
  onBack,
  onRetry,
  onMarkPaid,
}) => {
  const [actionError, setActionError] = useState<string | null>(null);

  const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>) =>
    translate(lang, key, vars);

  function dueLabel(item: PaymentDueItem): string {
    const dateText = formatShortCalendarDate(item.dueDate, lang);
    if (item.daysUntilDue < 0) {
      return `${t('overdueBy', { n: Math.abs(item.daysUntilDue) })} (${dateText})`;
    }
    if (item.daysUntilDue === 0) {
      return `${t('dueToday')} (${dateText})`;
    }
    if (item.daysUntilDue === 1) {
      return `${t('dueTomorrow')} (${dateText})`;
    }
    return `${t('dueInDays', { n: item.daysUntilDue })} (${dateText})`;
  }

  async function handleMarkPaidClick(bedId: string) {
    setActionError(null);
    try {
      await onMarkPaid(bedId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not record payment.');
    }
  }

  return (
    <div className="min-h-screen bg-brand-surface px-4 py-5 pb-24">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t('back')}
            className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full border-2 border-brand-outline bg-brand-card text-brand-ink"
          >
            <BackIcon className="h-6 w-6" />
          </button>
          <h1 className="text-3xl font-bold text-brand-ink">{t('paymentsTitle')}</h1>
        </div>

        <p className="rounded-card border-2 border-brand-border bg-brand-card p-4 text-base text-brand-ink">
          {t('paymentsRuleText')}
        </p>

        {actionError && (
          <div
            role="alert"
            className="rounded-card border-2 border-alert-dangerBg bg-red-50 p-4 text-base font-bold text-alert-dangerBg"
          >
            {actionError}
          </div>
        )}

        {loading ? (
          <div className="rounded-card border-2 border-brand-border bg-brand-card p-6 text-center text-lg font-bold text-brand-muted">
            Loading payments...
          </div>
        ) : error ? (
          <div className="space-y-4 rounded-card border-2 border-alert-dangerBg bg-red-50 p-6 text-center">
            <p role="alert" className="text-lg font-bold text-alert-dangerBg">
              {error}
            </p>
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[52px] rounded-card bg-brand-black px-6 text-lg font-bold text-white"
            >
              Try again
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-card border-2 border-status-freeBorder bg-brand-card p-6 text-center text-xl font-bold text-status-freeText">
            {t('noPaymentsDue')}
          </div>
        ) : (
          <ul className="space-y-3">
            {items.map((item) => (
              <li
                key={item.bedId}
                className="rounded-card border-2 border-brand-outline bg-brand-card p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xl font-bold text-brand-ink">{item.residentName}</div>
                    <div className="text-base font-bold text-brand-muted">
                      {t('bedTitle', { room: item.roomName, number: item.bedNumber })}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-pill px-3 py-1.5 text-sm font-bold ${
                      item.paid
                        ? 'bg-alert-okBg text-white'
                        : 'bg-alert-badge text-white'
                    }`}
                  >
                    {item.paid ? t('paid') : t('notPaid')}
                  </span>
                </div>

                <div
                  className={`mt-2 text-base font-bold ${
                    item.paid ? 'text-status-freeText' : 'text-alert-badge'
                  }`}
                >
                  {dueLabel(item)}
                </div>

                {!item.paid && (
                  <button
                    type="button"
                    disabled={busyBedId === item.bedId}
                    onClick={() => void handleMarkPaidClick(item.bedId)}
                    className="mt-3 flex min-h-[60px] w-full items-center justify-center gap-2 rounded-card bg-alert-okBg px-5 text-xl font-bold text-white disabled:opacity-60"
                  >
                    <CheckIcon className="h-6 w-6" />
                    <span>{t('markAsPaid')}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
