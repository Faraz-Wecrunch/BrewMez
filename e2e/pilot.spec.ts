import { expect, test } from '@playwright/test';
import { E2E_WEB_URL } from './env';
import {
  acceptPending,
  addLatteWithOatMilk,
  closeTablePaid,
  expireOrder,
  openTable,
  prepareAtBar,
  rejectPending,
  sendOrder,
  serveAtFloor,
  staffLogin,
} from './helpers';

// Spec 12.1: three flows only. They share the floor screen, so they run in order.
test.describe.configure({ mode: 'serial' });

test('flow 1: order a latte with oat milk, accept, prepare, serve and close with cash', async ({
  page,
  context,
}) => {
  await openTable(page, 'T1');
  await addLatteWithOatMilk(page);
  await sendOrder(page);

  const staff = await context.newPage();
  await staffLogin(staff);
  await acceptPending(staff);
  await prepareAtBar(staff);
  await serveAtFloor(staff);

  // The customer screen updates from the SSE events without a refresh.
  await expect(page.getByText(/^Served\. Total/)).toBeVisible();

  await closeTablePaid(staff, 'T1');
});

test('flow 2: staff reject with a reason, the customer reorders, a second order expires', async ({
  page,
  context,
}) => {
  await openTable(page, 'T2');
  await addLatteWithOatMilk(page);
  const firstId = await sendOrder(page);

  const staff = await context.newPage();
  await staffLogin(staff);
  await rejectPending(staff, 'Table is empty');

  await page.goto(`/orders/${firstId}`);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('This order was rejected: Table is empty')).toBeVisible();

  await page.getByRole('button', { name: 'Reorder' }).click();
  await expect(page.getByText('Added to your cart.')).toBeVisible();
  await page.getByRole('link', { name: 'Go to cart' }).click();
  await page.getByLabel('Pay at table').check();
  await page.getByRole('button', { name: 'Send order to staff' }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  const secondId = page.url().split('/').pop()!;

  await expireOrder(secondId);
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`/api/c/orders/${secondId}`);
        if (!response.ok()) return `HTTP ${response.status()}`;
        return ((await response.json()) as { data: { status: string } }).data.status;
      },
      { timeout: 90_000, intervals: [2_000] },
    )
    .toBe('expired');

  await page.reload();
  await expect(
    page.getByText('This order was not confirmed, please try again or ask staff.'),
  ).toBeVisible();
  await expect(page.getByText('Expired', { exact: true })).toBeVisible();
});

test('flow 3: a second phone is flagged as a new device, then the closed table ends both sessions', async ({
  page,
  context,
  browser,
}) => {
  await openTable(page, 'T3');
  await addLatteWithOatMilk(page);
  await sendOrder(page);

  const staff = await context.newPage();
  await staffLogin(staff);
  await acceptPending(staff);

  const otherContext = await browser.newContext({ baseURL: E2E_WEB_URL });
  const secondPhone = await otherContext.newPage();
  await openTable(secondPhone, 'T3');
  await addLatteWithOatMilk(secondPhone);
  await sendOrder(secondPhone);

  await staff.goto('/staff/floor');
  await expect(staff.getByText('New device')).toBeVisible();
  await staff.getByRole('button', { name: 'Reject', exact: true }).click();
  const dialog = staff.getByRole('dialog', { name: /^Reject / });
  await dialog.getByRole('button', { name: 'Table is empty', exact: true }).click();
  await dialog.getByRole('button', { name: 'Reject order' }).click();
  await expect(staff.getByText('No orders waiting.')).toBeVisible();

  await closeTablePaid(staff, 'T3');

  // The closed table revoked every device session: the first phone's next request is 401.
  const menu = await context.request.get('/api/c/menu');
  expect(menu.status()).toBe(401);
  expect((await menu.json()).error.code).toBe('session_expired');
  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: 'Scan again' })).toBeVisible();

  await otherContext.close();
});
