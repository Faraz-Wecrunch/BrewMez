import { describe, expect, it } from 'vitest';
import type { Principal } from './permissions.js';
import { ACTIONS, can, PERMISSIONS } from './permissions.js';
import type { Action } from './permissions.js';

// Mirrors the authorization matrix in section 11.2. If the matrix changes, this test
// and PERMISSIONS must change together.
const MATRIX: Record<Action, Principal[]> = {
  'order.place': ['device'],
  'order.view_own': ['device'],
  'order.accept_reject': ['owner', 'manager', 'floor'],
  'ticket.preparing_ready': ['owner', 'manager', 'bar', 'kitchen'],
  'ticket.serve': ['owner', 'manager', 'floor'],
  'billing.void_and_close': ['owner', 'manager', 'floor'],
  'availability.toggle': ['owner', 'manager', 'floor', 'bar', 'kitchen'],
  'device.block': ['owner', 'manager', 'floor'],
  'menu.edit': ['owner', 'manager'],
  'tables.manage': ['owner', 'manager'],
  'staff.manage_basic': ['owner', 'manager'],
  'staff.manage_privileged': ['owner'],
  'staff.reset_password': ['owner'],
  'settings.security': ['owner'],
  'settings.other': ['owner', 'manager'],
  'reports.today': ['owner', 'manager'],
  'audit.view': ['owner'],
};

const ALL_PRINCIPALS: Principal[] = ['owner', 'manager', 'floor', 'bar', 'kitchen', 'device'];

describe('permissions', () => {
  it('every action is covered by the matrix', () => {
    expect(Object.keys(MATRIX).sort()).toEqual([...ACTIONS].sort());
  });

  it.each(ACTIONS)('matches the spec for %s', (action) => {
    for (const principal of ALL_PRINCIPALS) {
      expect(can(principal, action), `${principal} / ${action}`).toBe(
        MATRIX[action].includes(principal),
      );
    }
  });

  it('denies anything not explicitly listed', () => {
    for (const principal of ALL_PRINCIPALS) {
      const granted = MATRIX[ACTIONS[0]].includes(principal);
      expect(granted).toBe(PERMISSIONS[principal].has(ACTIONS[0]));
    }
    expect(can('floor', 'menu.edit')).toBe(false);
    expect(can('bar', 'order.accept_reject')).toBe(false);
    expect(can('kitchen', 'billing.void_and_close')).toBe(false);
    expect(can('device', 'order.accept_reject')).toBe(false);
  });

  it('only the owner can do owner-only work', () => {
    for (const action of ['staff.manage_privileged', 'staff.reset_password', 'settings.security', 'audit.view'] as const) {
      expect(can('owner', action)).toBe(true);
      expect(can('manager', action)).toBe(false);
    }
  });
});
