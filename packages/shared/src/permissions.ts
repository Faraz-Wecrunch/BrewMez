import type { StaffRole } from './constants.js';

/** Customer devices are a principal but not a users.role. */
export type Principal = StaffRole | 'device';

export const ACTIONS = [
  'order.place',
  'order.view_own',
  'order.accept_reject',
  'ticket.preparing_ready',
  'ticket.serve',
  'billing.void_and_close',
  'availability.toggle',
  'device.block',
  'menu.edit',
  'tables.manage',
  'staff.manage_basic',
  'staff.manage_privileged',
  'staff.reset_password',
  'settings.security',
  'settings.other',
  'reports.today',
  'audit.view',
] as const;
export type Action = (typeof ACTIONS)[number];

const set = (...actions: Action[]): ReadonlySet<Action> => new Set(actions);

const STAFF_ACTIONS = ACTIONS.filter(
  (action) => action !== 'order.place' && action !== 'order.view_own',
);

// Section 11.2 of the spec. Default is deny: a role missing from a list has no access.
// Ticket advancing is split the way section 7.4 states it: floor serves, bar and kitchen
// move their own station's tickets, manager and owner can do both.
// Placing and viewing orders belongs to customer devices only, never to a staff role.
export const PERMISSIONS: Record<Principal, ReadonlySet<Action>> = {
  owner: set(...STAFF_ACTIONS),
  manager: set(
    'order.accept_reject',
    'ticket.preparing_ready',
    'ticket.serve',
    'billing.void_and_close',
    'availability.toggle',
    'device.block',
    'menu.edit',
    'tables.manage',
    'staff.manage_basic',
    'settings.other',
    'reports.today',
  ),
  floor: set(
    'order.accept_reject',
    'ticket.serve',
    'billing.void_and_close',
    'availability.toggle',
    'device.block',
  ),
  bar: set('ticket.preparing_ready', 'availability.toggle'),
  kitchen: set('ticket.preparing_ready', 'availability.toggle'),
  device: set('order.place', 'order.view_own'),
};

export function can(principal: Principal, action: Action): boolean {
  return PERMISSIONS[principal].has(action);
}
