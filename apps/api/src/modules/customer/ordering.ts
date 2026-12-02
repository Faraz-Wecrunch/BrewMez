import type { OpeningHours, Ordering } from '@brewmez/shared';

type DayKey = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
const DAY_KEYS: DayKey[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':');
  return Number(hours) * 60 + Number(minutes);
}

/**
 * Branch-local wall clock. A null schedule means no enforcement; a missing day is closed.
 * A close time earlier than the open time runs past midnight, so the previous day also counts.
 * Equal open and close times mean the day is closed.
 */
export function isWithinOpeningHours(
  hours: OpeningHours | null,
  now: Date,
  timeZone: string,
): boolean {
  if (hours === null) return true;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const weekday = parts.find((part) => part.type === 'weekday')?.value.toLowerCase().slice(0, 3);
  const dayIndex = DAY_KEYS.findIndex((key) => key === weekday);
  if (dayIndex < 0) return true;

  const minute =
    Number(parts.find((part) => part.type === 'hour')?.value ?? '0') * 60 +
    Number(parts.find((part) => part.type === 'minute')?.value ?? '0');

  const today = hours[DAY_KEYS[dayIndex]!];
  if (today) {
    const open = minutesOfDay(today.open);
    const close = minutesOfDay(today.close);
    if (close > open && minute >= open && minute < close) return true;
    if (close < open && minute >= open) return true;
  }

  // After midnight, yesterday's overnight window still covers the small hours.
  const yesterday = hours[DAY_KEYS[(dayIndex + 6) % 7]!];
  if (yesterday) {
    const open = minutesOfDay(yesterday.open);
    const close = minutesOfDay(yesterday.close);
    if (close < open && minute < close) return true;
  }

  return false;
}

export interface OrderingInput {
  orderingEnabled: boolean;
  openingHours: OpeningHours | null;
  timeZone: string;
  now?: Date;
}

/** Section 16.3: the state both POST /c/session and GET /c/menu return. */
export function getOrderingState(input: OrderingInput): Ordering {
  if (!input.orderingEnabled) {
    return {
      open: false,
      reason: 'paused',
      message: 'Ordering is paused right now, please ask staff.',
    };
  }
  if (isWithinOpeningHours(input.openingHours, input.now ?? new Date(), input.timeZone)) {
    return { open: true, reason: 'none', message: '' };
  }
  return {
    open: false,
    reason: 'outside_hours',
    message: 'We are closed right now, please ask staff.',
  };
}
