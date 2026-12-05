import { expect, type Page } from '@playwright/test';
import { Client } from 'pg';
import { E2E_DATABASE_URL, E2E_OWNER_EMAIL, E2E_OWNER_PASSWORD } from './env';

async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

export async function tableToken(label: string): Promise<string> {
  const rows = await query<{ qr_token: string }>(
    'select qr_token from dining_tables where label = $1',
    [label],
  );
  if (!rows[0]) throw new Error(`No seeded table ${label}`);
  return rows[0].qr_token;
}

/** C1: scan the table QR and wait for the menu. */
export async function openTable(page: Page, label: string): Promise<void> {
  await page.goto(`/t/${await tableToken(label)}`);
  await expect(page.getByRole('searchbox', { name: 'Search the menu' })).toBeVisible();
}

/** C2/C3: Cafe Latte with oat milk, the flow named in 12.1. */
export async function addLatteWithOatMilk(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Cafe Latte/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Cafe Latte' });
  await sheet.locator('label', { hasText: 'Oat Milk' }).locator('input').check();
  await sheet.getByRole('button', { name: /Add to cart/ }).click();
}

/** C4: send the cart and land on the pending order detail. Returns the order id. */
export async function sendOrder(page: Page): Promise<string> {
  await page.getByRole('link', { name: 'View cart' }).click();
  await page.getByLabel('Pay at table').check();
  await page.getByRole('button', { name: 'Send order to staff' }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Waiting for staff to confirm', { exact: false })).toBeVisible();
  return page.url().split('/').pop()!;
}

export async function staffLogin(page: Page): Promise<void> {
  await page.goto('/staff/login');
  await page.getByLabel('Email').fill(E2E_OWNER_EMAIL);
  await page.getByLabel('Password').fill(E2E_OWNER_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff\/floor/);
  await expect(page.getByRole('heading', { name: 'Floor' })).toBeVisible();
}

/** S2: accept the only pending order. */
export async function acceptPending(page: Page): Promise<void> {
  await page.goto('/staff/floor');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('No orders waiting.')).toBeVisible();
}

/** S2: reject the only pending order with a reason. */
export async function rejectPending(page: Page, reason: string): Promise<void> {
  await page.goto('/staff/floor');
  await page.getByRole('button', { name: 'Reject', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Reject / });
  await dialog.getByRole('button', { name: reason, exact: true }).click();
  await dialog.getByRole('button', { name: 'Reject order' }).click();
  await expect(page.getByText('No orders waiting.')).toBeVisible();
}

/** S3 bar: start, then ready. */
export async function prepareAtBar(page: Page): Promise<void> {
  await page.goto('/staff/bar');
  await expect(page.getByRole('heading', { name: 'Bar station' })).toBeVisible();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const ready = page.getByRole('button', { name: 'Ready', exact: true });
  await expect(ready).toBeVisible();
  await ready.click();
  await expect(ready).toHaveCount(0);
}

/** S2: serve the ready ticket. */
export async function serveAtFloor(page: Page): Promise<void> {
  await page.goto('/staff/floor');
  await page.getByRole('button', { name: 'Mark served' }).click();
  await expect(page.getByText('Nothing ready right now.')).toBeVisible();
}

/** S4: close the occupied table with cash. */
export async function closeTablePaid(page: Page, label: string): Promise<void> {
  await page.goto('/staff/floor');
  await page.getByRole('link', { name: new RegExp(`^${label}`) }).click();
  await expect(page.getByRole('heading', { name: `Table ${label}` })).toBeVisible();
  await page.getByRole('button', { name: 'Mark paid' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark paid and close table' });
  await dialog.getByRole('button', { name: 'Close table' }).click();
  await expect(page.getByText('Table closed.')).toBeVisible();
}

/** Moves a pending order's expiry into the past so the 30-second expiry job takes it. */
export async function expireOrder(orderId: string): Promise<void> {
  await query("update orders set expires_at = now() - interval '1 minute' where id = $1", [
    orderId,
  ]);
}
