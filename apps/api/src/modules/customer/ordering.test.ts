import type { OpeningHours } from '@brewmez/shared';
import { describe, expect, it } from 'vitest';
import { getOrderingState, isWithinOpeningHours } from './ordering.js';

// 2026-12-03 is a Thursday.
const thursdayNoon = new Date('2026-12-03T12:00:00Z');
const thursdayNight = new Date('2026-12-03T20:00:00Z');
const fridayEarly = new Date('2026-12-04T01:00:00Z');

describe('opening hours', () => {
  it('does not enforce a null schedule', () => {
    expect(isWithinOpeningHours(null, thursdayNoon, 'UTC')).toBe(true);
  });

  it('is closed on a day missing from the schedule', () => {
    const hours: OpeningHours = { wed: { open: '08:00', close: '23:00' } };
    expect(isWithinOpeningHours(hours, thursdayNoon, 'UTC')).toBe(false);
  });

  it('covers a normal same-day window', () => {
    const hours: OpeningHours = { thu: { open: '10:00', close: '18:00' } };
    expect(isWithinOpeningHours(hours, thursdayNoon, 'UTC')).toBe(true);
    expect(isWithinOpeningHours(hours, thursdayNight, 'UTC')).toBe(false);
  });

  it('runs an overnight window past midnight into the next day', () => {
    const hours: OpeningHours = { thu: { open: '20:00', close: '02:00' } };
    expect(isWithinOpeningHours(hours, new Date('2026-12-03T22:00:00Z'), 'UTC')).toBe(true);
    expect(isWithinOpeningHours(hours, fridayEarly, 'UTC')).toBe(true);
    expect(isWithinOpeningHours(hours, new Date('2026-12-04T03:00:00Z'), 'UTC')).toBe(false);
  });

  it('treats equal open and close times as closed', () => {
    const hours: OpeningHours = { thu: { open: '08:00', close: '08:00' } };
    expect(isWithinOpeningHours(hours, thursdayNoon, 'UTC')).toBe(false);
  });

  it('reads the wall clock in the branch timezone', () => {
    // 12:00 UTC is 17:00 in Asia/Karachi, past a 09:00-16:00 window that would be open in UTC.
    const hours: OpeningHours = { thu: { open: '09:00', close: '16:00' } };
    expect(isWithinOpeningHours(hours, thursdayNoon, 'UTC')).toBe(true);
    expect(isWithinOpeningHours(hours, thursdayNoon, 'Asia/Karachi')).toBe(false);
  });
});

describe('ordering state', () => {
  it('reports paused before checking opening hours', () => {
    const state = getOrderingState({
      orderingEnabled: false,
      openingHours: { thu: { open: '09:00', close: '18:00' } },
      timeZone: 'UTC',
      now: thursdayNoon,
    });
    expect(state).toMatchObject({ open: false, reason: 'paused' });
    expect(state.message).toContain('paused');
  });

  it('reports outside_hours and open', () => {
    const hours: OpeningHours = { thu: { open: '10:00', close: '18:00' } };
    expect(
      getOrderingState({ orderingEnabled: true, openingHours: hours, timeZone: 'UTC', now: thursdayNight }),
    ).toMatchObject({ open: false, reason: 'outside_hours' });
    expect(
      getOrderingState({ orderingEnabled: true, openingHours: hours, timeZone: 'UTC', now: thursdayNoon }),
    ).toEqual({ open: true, reason: 'none', message: '' });
  });
});
