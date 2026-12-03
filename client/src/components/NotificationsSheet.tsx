import React, { useState } from 'react';
import { NotificationItem } from '../types';
import { Language, translate } from '../i18n/translations';
import { BottomSheet } from './ui/Primitives';

interface NotificationsSheetProps {
  open: boolean;
  notifications: NotificationItem[];
  error: string | null;
  lang: Language;
  busy: boolean;
  onClose: () => void;
  onRetry: () => Promise<void>;
  onRunNow: () => Promise<void>;
}

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({
  open,
  notifications,
  error,
  lang,
  busy,
  onClose,
  onRetry,
  onRunNow,
}) => {
  const [runError, setRunError] = useState<string | null>(null);
  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  async function handleRunNow() {
    setRunError(null);
    try {
      await onRunNow();
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Could not run reminder check.');
    }
  }

  async function handleRetry() {
    setRunError(null);
    try {
      await onRetry();
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Could not load reminders.');
    }
  }

  const displayedError = runError ?? error;

  return (
    <BottomSheet open={open} title={t('notifications')} closeLabel={t('close')} onClose={onClose}>
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => void handleRunNow()}
          disabled={busy}
          className="min-h-[56px] w-full rounded-card bg-brand-black px-4 text-lg font-bold text-white disabled:opacity-60"
        >
          {t('runReminderCheck')}
        </button>

        {displayedError && (
          <div
            role="alert"
            className="space-y-3 rounded-tile border-2 border-alert-dangerBg bg-red-50 p-3 text-base font-bold text-alert-dangerBg"
          >
            <p>{displayedError}</p>
            {error && (
              <button
                type="button"
                onClick={() => void handleRetry()}
                disabled={busy}
                className="min-h-[44px] rounded-tile bg-brand-black px-4 text-sm font-bold text-white disabled:opacity-60"
              >
                Try again
              </button>
            )}
          </div>
        )}

        {notifications.length === 0 ? (
          <div className="rounded-card border-2 border-brand-border bg-brand-surface p-5 text-center text-base font-bold text-brand-muted">
            {t('noRemindersYet')}
          </div>
        ) : (
          <ul className="space-y-3">
            {notifications.map((n) => (
              <li
                key={n.id}
                className="rounded-card border-2 border-brand-outline bg-brand-surface p-4"
              >
                <div className="mb-1 text-sm font-bold text-brand-muted">{n.runDateKey}</div>
                <pre className="whitespace-pre-wrap font-sans text-base text-brand-ink">
                  {n.message}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
};
