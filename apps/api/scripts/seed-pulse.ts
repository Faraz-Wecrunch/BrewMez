import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { StaffRole } from '@brewmez/shared';
import type { PoolClient } from 'pg';
import { pool } from '../src/db/pool.js';
import { withTransaction } from '../src/db/tx.js';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../src/modules/auth/password.js';

/**
 * Imports the canonical Pulse menu from docs/pulse-seed-data.md (section 6.9).
 * Rupee prices in the doc become minor units here. Running it again only fills gaps:
 * it never duplicates rows, never overwrites a price edited in the admin, and never
 * re-enables an item the owner retired. Renaming a seeded category or item in the
 * admin and re-running the seed recreates the original name, so run it at install.
 */

type Station = 'bar' | 'kitchen';

interface SeedItem {
  name: string;
  rupees: number;
}

interface SeedCategory {
  name: string;
  station: Station;
  items: SeedItem[];
}

const MENU: SeedCategory[] = [
  {
    name: 'Hot Drinks',
    station: 'bar',
    items: [
      { name: 'Espresso Doppio', rupees: 520 },
      { name: 'Cortado', rupees: 620 },
      { name: 'Piccolo', rupees: 670 },
      { name: 'Americano', rupees: 560 },
      { name: 'Flat White', rupees: 720 },
      { name: 'Cappuccino', rupees: 680 },
      { name: 'Cafe Latte', rupees: 680 },
      { name: 'Spanish Latte', rupees: 850 },
      { name: 'Pistachio Latte', rupees: 1360 },
      { name: 'Nutty Mocha', rupees: 980 },
      { name: 'Affogato', rupees: 750 },
      { name: 'Hazel Hug', rupees: 990 },
      { name: 'Hot Chocolate', rupees: 930 },
      { name: 'Flavoured Latte', rupees: 950 },
    ],
  },
  {
    name: 'Iced and Specials',
    station: 'bar',
    items: [
      { name: 'Iced Latte', rupees: 680 },
      { name: 'Iced Spanish Latte', rupees: 885 },
      { name: 'Iced Americano', rupees: 565 },
      { name: 'Iced Cortado', rupees: 620 },
      { name: 'Mango Matcha', rupees: 1199 },
      { name: 'Strawberry Matcha', rupees: 1015 },
      { name: 'Organic Matcha (Iced)', rupees: 1090 },
      { name: 'Vanilla Matcha', rupees: 1050 },
      { name: 'Caramel Crushed', rupees: 1050 },
      { name: 'Lotus Pistachio Latte', rupees: 1360 },
      { name: 'Blended Affogato', rupees: 930 },
      { name: 'Dirty Espresso', rupees: 1130 },
      { name: 'Cloudy Matcha', rupees: 1199 },
      { name: 'Salted Matcha', rupees: 1190 },
      { name: 'Cloud Foam Americano', rupees: 950 },
      { name: 'Caramel Vanilla', rupees: 1220 },
      { name: 'Lotus', rupees: 1460 },
      { name: 'Pulse Crema', rupees: 1320 },
      { name: 'Salted Cream Cloud Matcha', rupees: 1150 },
      { name: 'Pulse Signature Frappe', rupees: 1320 },
    ],
  },
  {
    name: 'Filter Coffee',
    station: 'bar',
    items: [
      { name: 'V60 Hot', rupees: 850 },
      { name: 'V60 Cold', rupees: 850 },
    ],
  },
  {
    name: 'Beverages',
    station: 'bar',
    items: [
      { name: 'Still Water', rupees: 180 },
      { name: 'Sparkling Water', rupees: 245 },
    ],
  },
  {
    name: 'Salads',
    station: 'kitchen',
    items: [
      { name: 'Chicken Caesar Salad', rupees: 1450 },
      { name: 'Corn & Feta Crunch Salad', rupees: 1550 },
    ],
  },
  {
    name: 'Croissants',
    station: 'kitchen',
    items: [
      { name: 'Almond', rupees: 950 },
      { name: 'Butter', rupees: 650 },
      { name: 'Chocolate', rupees: 850 },
      { name: 'Magnum Croissant', rupees: 1250 },
      { name: 'Pistachio', rupees: 1000 },
    ],
  },
  {
    name: 'Desserts',
    station: 'kitchen',
    items: [
      { name: 'Brownie Kunafa', rupees: 1720 },
      { name: 'Chocolate Brownie', rupees: 1500 },
      { name: 'Dark Desire', rupees: 1499 },
      { name: 'French Toast (Mini)', rupees: 1350 },
      { name: 'French Toast (Lotus)', rupees: 2250 },
      { name: 'French Toast (Nutella)', rupees: 1980 },
      { name: 'Tiramisu', rupees: 1250 },
      { name: 'Cheese Cake', rupees: 1550 },
      { name: 'San-Sebastian', rupees: 1450 },
    ],
  },
  {
    name: 'Burgers and Magnetics',
    station: 'kitchen',
    items: [
      { name: 'Dynamite Chicken', rupees: 750 },
      { name: 'Tender Box', rupees: 1200 },
      { name: 'Explosion Burger (Beef)', rupees: 975 },
      { name: 'Korean Burger (Chicken)', rupees: 1250 },
      { name: 'Mozzarella Sticks', rupees: 880 },
      { name: 'Smash Burger (Beef)', rupees: 925 },
      { name: 'Espresso Rub Burger (Beef)', rupees: 899 },
      { name: 'Fire Burger (Chicken)', rupees: 970 },
      { name: 'Peri Peri Fries', rupees: 830 },
      { name: 'Signature Fries', rupees: 749 },
      { name: 'Curly Fries', rupees: 600 },
      { name: 'Seasoning Fries', rupees: 449 },
      { name: 'Chicken Bites With Fries', rupees: 950 },
      { name: 'Wedges', rupees: 250 },
    ],
  },
  {
    name: 'Sandwiches',
    station: 'kitchen',
    items: [
      { name: 'Explosion Sandwich', rupees: 1350 },
      { name: 'Grilled Chicken Sandwich', rupees: 1250 },
      { name: 'Cheesy Chicken Toast', rupees: 1250 },
      { name: 'Beef Cubano', rupees: 2000 },
      { name: 'Chicken Caesar', rupees: 1250 },
      { name: 'Caesar Crosso', rupees: 1650 },
      { name: 'Pulse Melt', rupees: 1230 },
      { name: 'Manhattan Korean', rupees: 1499 },
    ],
  },
];

interface SeedOptionGroup {
  name: string;
  minSelect: number;
  maxSelect: number;
  options: { name: string; rupees: number }[];
}

const OPTION_GROUPS: SeedOptionGroup[] = [
  {
    name: 'Milk',
    minSelect: 0,
    maxSelect: 1,
    options: [
      { name: 'Lactose Free Milk', rupees: 100 },
      { name: 'Skimmed Milk', rupees: 100 },
      { name: 'Almond Milk', rupees: 500 },
      { name: 'Hazelnut Milk', rupees: 500 },
      { name: 'Oat Milk', rupees: 500 },
    ],
  },
  {
    name: 'Drink add-ons',
    minSelect: 0,
    maxSelect: 6,
    options: [
      { name: 'Espresso Shot', rupees: 290 },
      { name: 'Extra Ice Cream', rupees: 115 },
      { name: 'Extra Matcha', rupees: 400 },
      { name: 'Honey', rupees: 60 },
      { name: 'Cheese Foam', rupees: 200 },
      { name: 'Whipped Cream', rupees: 200 },
    ],
  },
  {
    name: 'Flavour',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { name: 'Caramel', rupees: 0 },
      { name: 'Hazelnut', rupees: 0 },
      { name: 'Vanilla', rupees: 0 },
    ],
  },
  {
    name: 'Bread',
    minSelect: 1,
    maxSelect: 1,
    options: [
      { name: 'Sourdough', rupees: 0 },
      { name: 'Brioche', rupees: 0 },
    ],
  },
];

/** Seed doc: milk is excluded from these eight drinks. */
const NO_MILK = new Set([
  'Espresso Doppio',
  'Americano',
  'Iced Americano',
  'Cloud Foam Americano',
  'V60 Hot',
  'V60 Cold',
  'Still Water',
  'Sparkling Water',
]);

/** Seed doc: drink add-ons skip V60, water and food. */
const NO_ADDONS = new Set(['V60 Hot', 'V60 Cold', 'Still Water', 'Sparkling Water']);

const TAX_RATES = [
  { method: 'cash', bps: 1600 },
  { method: 'card', bps: 800 },
  { method: 'wallet', bps: 800 },
  { method: 'other', bps: 1600 },
] as const;

/**
 * The owner asked for one account per role and will edit them later. Temporary passwords are
 * printed once at seed time and every account must change its password at first sign-in.
 */
const SEED_STAFF: readonly { role: StaffRole; email: string; name: string }[] = [
  { role: 'manager', email: 'manager@pulse.local', name: 'Pulse Manager' },
  { role: 'floor', email: 'floor@pulse.local', name: 'Pulse Floor' },
  { role: 'bar', email: 'bar@pulse.local', name: 'Pulse Bar' },
  { role: 'kitchen', email: 'kitchen@pulse.local', name: 'Pulse Kitchen' },
];

export interface CreatedStaff {
  email: string;
  role: StaffRole;
  temporaryPassword: string;
}

export interface SeedPulseInput {
  ownerEmail?: string;
  ownerPassword?: string;
  ownerName?: string;
}

export interface SeedPulseResult {
  brandId: string;
  branchId: string;
  categories: number;
  items: number;
  createdOwner: boolean;
  createdStaff: CreatedStaff[];
}

async function upsertBrand(client: PoolClient): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into brands (name, slug) values ('Pulse Coffee', 'pulse')
     on conflict (slug) do update set name = excluded.name, updated_at = now()
     returning id`,
  );
  return rows[0]!.id;
}

async function upsertBranch(client: PoolClient, brandId: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into branches (brand_id, name, slug) values ($1, 'Pulse Coffee', 'main')
     on conflict (brand_id, slug) do update set name = excluded.name, updated_at = now()
     returning id`,
    [brandId],
  );
  return rows[0]!.id;
}

async function seedSettings(client: PoolClient, branchId: string): Promise<void> {
  await client.query(
    'insert into branch_settings (branch_id) values ($1) on conflict (branch_id) do nothing',
    [branchId],
  );
  for (const rule of TAX_RATES) {
    await client.query(
      `insert into branch_tax_rules (branch_id, payment_method, rate_bps) values ($1, $2, $3)
       on conflict (branch_id, payment_method) do update set rate_bps = excluded.rate_bps`,
      [branchId, rule.method, rule.bps],
    );
  }
}

async function seedTables(client: PoolClient, brandId: string, branchId: string): Promise<void> {
  for (let number = 1; number <= 10; number += 1) {
    await client.query(
      `insert into dining_tables (brand_id, branch_id, label, qr_token) values ($1, $2, $3, $4)
       on conflict (branch_id, label) do nothing`,
      [brandId, branchId, `T${number}`, randomBytes(24).toString('base64url')],
    );
  }
}

async function seedOwner(
  client: PoolClient,
  brandId: string,
  input: { email: string; passwordHash: string; name: string },
): Promise<boolean> {
  const existing = await client.query('select 1 from users where lower(email) = lower($1)', [
    input.email,
  ]);
  if ((existing.rowCount ?? 0) > 0) return false;

  const { rows } = await client.query<{ id: string }>(
    `insert into users (brand_id, email, name, password_hash, role, must_change_password)
     values ($1, $2, $3, $4, 'owner', true) returning id`,
    [brandId, input.email, input.name, input.passwordHash],
  );
  await client.query(
    `insert into user_branches (user_id, branch_id)
     select $1, id from branches where brand_id = $2 and active
     on conflict do nothing`,
    [rows[0]!.id, brandId],
  );
  return true;
}

async function seedStaff(
  client: PoolClient,
  brandId: string,
  input: { email: string; name: string; role: StaffRole },
): Promise<CreatedStaff | null> {
  const existing = await client.query('select 1 from users where lower(email) = lower($1)', [
    input.email,
  ]);
  if ((existing.rowCount ?? 0) > 0) return null;

  const temporaryPassword = randomBytes(12).toString('base64url');
  const passwordHash = await hashPassword(temporaryPassword);
  const { rows } = await client.query<{ id: string }>(
    `insert into users (brand_id, email, name, password_hash, role, must_change_password)
     values ($1, $2, $3, $4, $5, true) returning id`,
    [brandId, input.email, input.name, passwordHash, input.role],
  );
  await client.query(
    `insert into user_branches (user_id, branch_id)
     select $1, id from branches where brand_id = $2 and active
     on conflict do nothing`,
    [rows[0]!.id, brandId],
  );
  return { email: input.email, role: input.role, temporaryPassword };
}

async function upsertCategory(
  client: PoolClient,
  brandId: string,
  category: SeedCategory,
  sortOrder: number,
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'select id from categories where brand_id = $1 and name = $2 limit 1',
    [brandId, category.name],
  );
  if (existing.rows[0]) {
    await client.query(
      `update categories set station = $3, sort_order = $4, updated_at = now()
       where brand_id = $1 and id = $2`,
      [brandId, existing.rows[0].id, category.station, sortOrder],
    );
    return existing.rows[0].id;
  }
  const { rows } = await client.query<{ id: string }>(
    'insert into categories (brand_id, name, station, sort_order) values ($1, $2, $3, $4) returning id',
    [brandId, category.name, category.station, sortOrder],
  );
  return rows[0]!.id;
}

async function upsertItem(
  client: PoolClient,
  brandId: string,
  categoryId: string,
  category: SeedCategory,
  item: SeedItem,
  sortOrder: number,
): Promise<string> {
  const priceMinor = item.rupees * 100;
  const sizeName = category.station === 'bar' ? 'Regular' : 'Standard';
  const existing = await client.query<{ id: string }>(
    'select id from items where brand_id = $1 and category_id = $2 and name = $3 limit 1',
    [brandId, categoryId, item.name],
  );

  let itemId = existing.rows[0]?.id;
  if (itemId) {
    await client.query('update items set sort_order = $2, updated_at = now() where id = $1', [
      itemId,
      sortOrder,
    ]);
  } else {
    const { rows } = await client.query<{ id: string }>(
      'insert into items (brand_id, category_id, name, sort_order) values ($1, $2, $3, $4) returning id',
      [brandId, categoryId, item.name, sortOrder],
    );
    itemId = rows[0]!.id;
  }

  const size = await client.query<{ id: string }>(
    'select id from item_sizes where item_id = $1 and name = $2 limit 1',
    [itemId, sizeName],
  );
  if (!size.rows[0]) {
    await client.query(
      `insert into item_sizes (brand_id, item_id, name, price_minor, is_default, sort_order)
       values ($1, $2, $3, $4, true, 0)`,
      [brandId, itemId, sizeName, priceMinor],
    );
  }

  return itemId;
}

async function upsertOptionGroup(
  client: PoolClient,
  brandId: string,
  group: SeedOptionGroup,
  sortOrder: number,
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    'select id from option_groups where brand_id = $1 and name = $2 limit 1',
    [brandId, group.name],
  );
  if (existing.rows[0]) {
    await client.query(
      `update option_groups set min_select = $3, max_select = $4, sort_order = $5
       where brand_id = $1 and id = $2`,
      [brandId, existing.rows[0].id, group.minSelect, group.maxSelect, sortOrder],
    );
    return existing.rows[0].id;
  }
  const { rows } = await client.query<{ id: string }>(
    `insert into option_groups (brand_id, name, min_select, max_select, sort_order)
     values ($1, $2, $3, $4, $5) returning id`,
    [brandId, group.name, group.minSelect, group.maxSelect, sortOrder],
  );
  return rows[0]!.id;
}

async function upsertOption(
  client: PoolClient,
  brandId: string,
  groupId: string,
  option: { name: string; rupees: number },
  sortOrder: number,
): Promise<void> {
  const priceDeltaMinor = option.rupees * 100;
  const existing = await client.query<{ id: string }>(
    'select id from options where group_id = $1 and name = $2 limit 1',
    [groupId, option.name],
  );
  if (existing.rows[0]) {
    await client.query('update options set sort_order = $2 where id = $1', [
      existing.rows[0].id,
      sortOrder,
    ]);
    return;
  }
  await client.query(
    `insert into options (brand_id, group_id, name, price_delta_minor, sort_order)
     values ($1, $2, $3, $4, $5)`,
    [brandId, groupId, option.name, priceDeltaMinor, sortOrder],
  );
}

export async function seedPulse(input: SeedPulseInput = {}): Promise<SeedPulseResult> {
  const ownerEmail = input.ownerEmail ?? process.env.OWNER_EMAIL;
  const ownerPassword = input.ownerPassword ?? process.env.OWNER_PASSWORD;
  if (!ownerEmail || !ownerPassword) {
    throw new Error('Set OWNER_EMAIL and OWNER_PASSWORD (see .env.example) before seeding');
  }
  if (ownerPassword.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`OWNER_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  const existingOwner = await pool.query('select 1 from users where lower(email) = lower($1)', [
    ownerEmail,
  ]);
  const passwordHash =
    (existingOwner.rowCount ?? 0) > 0 ? null : await hashPassword(ownerPassword);

  return withTransaction(async (client) => {
    const brandId = await upsertBrand(client);
    const branchId = await upsertBranch(client, brandId);
    await seedSettings(client, branchId);
    await seedTables(client, brandId, branchId);

    const createdOwner = passwordHash
      ? await seedOwner(client, brandId, {
          email: ownerEmail,
          passwordHash,
          name: input.ownerName ?? 'Pulse Owner',
        })
      : false;

    const createdStaff: CreatedStaff[] = [];
    for (const staff of SEED_STAFF) {
      const created = await seedStaff(client, brandId, staff);
      if (created) createdStaff.push(created);
    }

    const groupIds = new Map<string, string>();
    for (const [index, group] of OPTION_GROUPS.entries()) {
      const groupId = await upsertOptionGroup(client, brandId, group, index);
      groupIds.set(group.name, groupId);
      for (const [optionIndex, option] of group.options.entries()) {
        await upsertOption(client, brandId, groupId, option, optionIndex);
      }
    }

    const itemIds = new Map<string, string>();
    let itemCount = 0;
    for (const [categoryIndex, category] of MENU.entries()) {
      const categoryId = await upsertCategory(client, brandId, category, categoryIndex);
      for (const [itemIndex, item] of category.items.entries()) {
        const itemId = await upsertItem(
          client,
          brandId,
          categoryId,
          category,
          item,
          itemIndex,
        );
        itemIds.set(item.name, itemId);
        itemCount += 1;
      }
    }

    const attach = async (itemName: string, groupName: string): Promise<void> => {
      const itemId = itemIds.get(itemName);
      const groupId = groupIds.get(groupName);
      if (!itemId || !groupId) return;
      await client.query(
        `insert into item_option_groups (item_id, group_id, sort_order) values ($1, $2, $3)
         on conflict do nothing`,
        [itemId, groupId, OPTION_GROUPS.findIndex((group) => group.name === groupName)],
      );
    };

    for (const category of MENU.filter((entry) => entry.station === 'bar')) {
      for (const item of category.items) {
        if (!NO_MILK.has(item.name)) await attach(item.name, 'Milk');
        if (!NO_ADDONS.has(item.name)) await attach(item.name, 'Drink add-ons');
      }
    }
    await attach('Flavoured Latte', 'Flavour');
    await attach('Chicken Caesar', 'Bread');

    return {
      brandId,
      branchId,
      categories: MENU.length,
      items: itemCount,
      createdOwner,
      createdStaff,
    };
  });
}

async function main(): Promise<void> {
  const result = await seedPulse();
  console.log(
    `Seeded Pulse Coffee: ${result.categories} categories, ${result.items} items, ` +
      `10 tables and tax rules.`,
  );
  if (result.createdOwner) {
    console.log('Created the owner account from OWNER_EMAIL; the first sign-in must change its password.');
  } else {
    console.log('Owner account already existed; its password was left unchanged.');
  }
  for (const staff of result.createdStaff) {
    console.log(
      `Created ${staff.role} ${staff.email} with temporary password ${staff.temporaryPassword}; ` +
        'the first sign-in must change it.',
    );
  }
  if (result.createdStaff.length === 0) {
    console.log('Staff accounts already existed; their passwords were left unchanged.');
  }
}

const isCli = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isCli) {
  main()
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
