export function formatTodayIST(locale: 'en' | 'hi' = 'en'): string {
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());
}

export function formatShortCalendarDate(dateKey: string, locale: 'en' | 'hi' = 'en'): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateKey);
  if (!match) return dateKey;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return new Intl.DateTimeFormat(locale === 'hi' ? 'hi-IN' : 'en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
  }).format(dt);
}

export function addDaysToTodayIST(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  const utc = new Date(Date.UTC(year, month - 1, day) + days * 86_400_000);
  return utc.toISOString().slice(0, 10);
}

export function formatOrdinal(day: number, locale: 'en' | 'hi' = 'en'): string {
  if (locale === 'hi') {
    return `${day} तारीख`;
  }
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function defaultFloorName(order: number): string {
  const names = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'];
  return names[order] ?? `Floor ${order + 1}`;
}

export function defaultRoomName(floorOrder: number, roomIndex: number): string {
  if (floorOrder === 0) {
    return `Room G${roomIndex + 1}`;
  }
  return `Room ${floorOrder * 100 + roomIndex + 1}`;
}

export function nextFreeRoomName(floorOrder: number, existingNames: string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  let idx = existingNames.length;
  for (let attempt = 0; attempt < 200; attempt++) {
    const candidate = defaultRoomName(floorOrder, attempt);
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
    idx += 1;
  }
  return `Room ${idx + 1}`;
}
