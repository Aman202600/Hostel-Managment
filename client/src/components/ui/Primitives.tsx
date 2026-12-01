import React, { useEffect } from 'react';
import { CloseIcon, MinusIcon, PlusIcon } from './Icons';

interface StepperProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  formatValue?: (val: number) => string;
  helperText?: string;
}

export const Stepper: React.FC<StepperProps> = ({
  label,
  value,
  min,
  max,
  onChange,
  formatValue,
  helperText,
}) => {
  const display = formatValue ? formatValue(value) : String(value);

  return (
    <div className="space-y-2">
      <div className="text-lg font-bold text-brand-ink">{label}</div>
      <div className="flex items-center justify-between gap-3 rounded-card border-2 border-brand-outline bg-brand-card p-2">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          aria-label={`Decrease ${label}`}
          className="flex min-h-[56px] min-w-[56px] items-center justify-center rounded-tile border-2 border-brand-outline bg-brand-surface text-brand-ink disabled:opacity-40"
        >
          <MinusIcon className="h-6 w-6" />
        </button>

        <div className="px-3 text-center text-2xl font-bold text-brand-ink" aria-live="polite">
          {display}
        </div>

        <button
          type="button"
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          aria-label={`Increase ${label}`}
          className="flex min-h-[56px] min-w-[56px] items-center justify-center rounded-tile border-2 border-brand-outline bg-brand-surface text-brand-ink disabled:opacity-40"
        >
          <PlusIcon className="h-6 w-6" />
        </button>
      </div>
      {helperText && <p className="text-base text-brand-muted">{helperText}</p>}
    </div>
  );
};

interface BottomSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  closeLabel: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  title,
  subtitle,
  closeLabel,
  onClose,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-title"
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-sheet bg-brand-card p-5 shadow-2xl sm:rounded-sheet">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="sheet-title" className="text-2xl font-bold text-brand-ink">
              {title}
            </h2>
            {subtitle && <p className="mt-1 text-base text-brand-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-full border-2 border-brand-outline bg-brand-surface text-brand-ink"
          >
            <CloseIcon className="h-6 w-6" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

interface UndoToastProps {
  message: string | null;
  undoLabel: string;
  closeLabel: string;
  busy?: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

export const UndoToast: React.FC<UndoToastProps> = ({
  message,
  undoLabel,
  closeLabel,
  busy,
  onUndo,
  onDismiss,
}) => {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 z-40 mx-auto flex max-w-lg items-center justify-between gap-3 rounded-card bg-brand-black px-4 py-3 text-white shadow-xl"
    >
      <span className="text-base font-bold leading-snug">{message}</span>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onUndo}
          disabled={busy}
          className="min-h-[48px] rounded-tile bg-white px-4 text-base font-bold text-brand-black disabled:opacity-60"
        >
          {undoLabel}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={closeLabel}
          className="flex min-h-[48px] min-w-[48px] items-center justify-center rounded-tile border border-white/40 text-white"
        >
          <CloseIcon className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
};
