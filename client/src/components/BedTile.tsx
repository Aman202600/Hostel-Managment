import React from 'react';
import { Bed } from '../types';
import { Language, translate } from '../i18n/translations';
import { ClockIcon, PinIcon, PlusIcon } from './ui/Icons';

interface BedTileProps {
  bed: Bed;
  roomName: string;
  dimmed?: boolean;
  lang: Language;
  onSelect?: (bed: Bed) => void;
  interactive?: boolean;
}

export const BedTile: React.FC<BedTileProps> = ({
  bed,
  roomName,
  dimmed = false,
  lang,
  onSelect,
  interactive = true,
}) => {
  const statusWord =
    bed.status === 'PERMANENT'
      ? translate(lang, 'permanent')
      : bed.status === 'DAILY'
        ? translate(lang, 'daily')
        : translate(lang, 'free');

  const paymentAria =
    bed.status === 'PERMANENT'
      ? bed.paid
        ? 'payment received'
        : 'payment not received'
      : '';

  const ariaLabel = [
    `${roomName}`,
    `bed ${bed.number}`,
    bed.status === 'PERMANENT' ? 'Permanent' : bed.status === 'DAILY' ? 'Daily guest' : 'Free',
    paymentAria,
  ]
    .filter(Boolean)
    .join(', ');

  const styleClasses =
    bed.status === 'PERMANENT'
      ? 'bg-status-permanentBg text-status-permanentText border-2 border-status-permanentBg'
      : bed.status === 'DAILY'
        ? 'bg-status-dailyBg text-status-dailyText border-2 border-dashed border-status-dailyBorder'
        : 'bg-status-freeBg text-status-freeText border-2 border-solid border-status-freeBorder';

  const Icon =
    bed.status === 'PERMANENT'
      ? PinIcon
      : bed.status === 'DAILY'
        ? ClockIcon
        : PlusIcon;

  const content = (
    <>
      {bed.status === 'PERMANENT' && bed.paymentAlert && (
        <span
          aria-hidden="true"
          className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-alert-badge text-base font-bold text-alert-badgeText shadow"
        >
          !
        </span>
      )}
      <div className="flex w-full items-center justify-between gap-1">
        <span className="text-xl font-bold leading-none">{bed.number}</span>
        <Icon className="h-5 w-5 shrink-0" />
      </div>
      <span className="mt-1.5 block w-full truncate text-left text-sm font-bold leading-tight">
        {statusWord}
      </span>
    </>
  );

  if (!interactive) {
    return (
      <div
        className={`relative flex min-h-[68px] w-full flex-col justify-between rounded-tile p-2.5 ${styleClasses}`}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onSelect?.(bed)}
      aria-label={ariaLabel}
      className={`relative flex min-h-[68px] w-full flex-col justify-between rounded-tile p-2.5 text-left transition-opacity ${styleClasses} ${
        dimmed ? 'opacity-30' : 'opacity-100'
      }`}
    >
      {content}
    </button>
  );
};
