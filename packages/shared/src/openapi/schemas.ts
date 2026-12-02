import { z } from 'zod';
import { ERROR_CODES, STAFF_ROLES, STATIONS } from '../constants.js';

export const healthResponseSchema = z.object({
  data: z.object({ status: z.literal('ok') }),
});

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    fields: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

export const loginRequestSchema = z
  .object({
    email: z.email().max(320),
    password: z.string().min(1).max(200),
  })
  .strict();

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(10).max(200),
  })
  .strict();

export const authSessionSchema = z.object({
  user: z.object({
    id: z.uuid(),
    email: z.string(),
    name: z.string(),
    role: z.enum(STAFF_ROLES),
    mustChangePassword: z.boolean(),
  }),
  brand: z.object({ id: z.uuid(), name: z.string() }),
  branches: z.array(z.object({ id: z.uuid(), name: z.string() })),
});

export const authSessionResponseSchema = z.object({ data: authSessionSchema });

export const okResponseSchema = z.object({ data: z.object({ ok: z.literal(true) }) });

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type AuthSession = z.infer<typeof authSessionSchema>;

// ---------------------------------------------------------------------------
// Menu (section 6.5). Money fields are integer minor units, never floats.
// ---------------------------------------------------------------------------

const nameSchema = z.string().trim().min(1).max(100);
const minorUnitsSchema = z.number().int().min(0);

export const stationSchema = z.enum(STATIONS);

export const categorySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  station: stationSchema,
  sortOrder: z.number().int(),
  active: z.boolean(),
});

export const itemSizeSchema = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  name: z.string(),
  priceMinor: minorUnitsSchema,
  sortOrder: z.number().int(),
  isDefault: z.boolean(),
  active: z.boolean(),
});

export const menuOptionSchema = z.object({
  id: z.uuid(),
  groupId: z.uuid(),
  name: z.string(),
  priceDeltaMinor: minorUnitsSchema,
  sortOrder: z.number().int(),
  active: z.boolean(),
});

export const optionGroupSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  minSelect: z.number().int(),
  maxSelect: z.number().int(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  options: z.array(menuOptionSchema),
});

export const menuItemSchema = z.object({
  id: z.uuid(),
  categoryId: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  imageUrl: z.string().nullable(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  sizes: z.array(itemSizeSchema),
  optionGroups: z.array(optionGroupSchema),
});

export const categoriesResponseSchema = z.object({ data: z.array(categorySchema) });
export const categoryResponseSchema = z.object({ data: categorySchema });
export const itemsResponseSchema = z.object({ data: z.array(menuItemSchema) });
export const itemResponseSchema = z.object({ data: menuItemSchema });
export const itemSizeResponseSchema = z.object({ data: itemSizeSchema });
export const optionGroupsResponseSchema = z.object({ data: z.array(optionGroupSchema) });
export const optionGroupResponseSchema = z.object({ data: optionGroupSchema });
export const menuOptionResponseSchema = z.object({ data: menuOptionSchema });

export const createCategoryRequestSchema = z
  .object({ name: nameSchema, station: stationSchema })
  .strict();

export const updateCategoryRequestSchema = z
  .object({
    name: nameSchema.optional(),
    station: stationSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const reorderCategoriesRequestSchema = z
  .object({ ids: z.array(z.uuid()).min(1).max(200) })
  .strict();

export const createItemSizeInputSchema = z
  .object({
    name: nameSchema,
    priceMinor: minorUnitsSchema,
    isDefault: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
  })
  .strict();

export const createItemRequestSchema = z
  .object({
    name: nameSchema,
    categoryId: z.uuid(),
    description: z.string().max(1000).optional(),
    imageUrl: z.url().max(2048).optional(),
    sizes: z.array(createItemSizeInputSchema).min(1).max(20),
  })
  .strict();

export const updateItemRequestSchema = z
  .object({
    name: nameSchema.optional(),
    categoryId: z.uuid().optional(),
    description: z.string().max(1000).nullable().optional(),
    imageUrl: z.url().max(2048).nullable().optional(),
    active: z.boolean().optional(),
    optionGroupIds: z.array(z.uuid()).max(50).optional(),
  })
  .strict();

export const addItemSizeRequestSchema = createItemSizeInputSchema;

export const updateItemSizeRequestSchema = z
  .object({
    name: nameSchema.optional(),
    priceMinor: minorUnitsSchema.optional(),
    isDefault: z.boolean().optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
  })
  .strict();

export const createOptionGroupRequestSchema = z
  .object({
    name: nameSchema,
    minSelect: z.number().int().min(0).optional(),
    maxSelect: z.number().int().min(1).optional(),
    sortOrder: z.number().int().min(0).optional(),
  })
  .strict();

export const updateOptionGroupRequestSchema = z
  .object({
    name: nameSchema.optional(),
    minSelect: z.number().int().min(0).optional(),
    maxSelect: z.number().int().min(1).optional(),
    sortOrder: z.number().int().min(0).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const createOptionRequestSchema = z
  .object({
    name: nameSchema,
    priceDeltaMinor: minorUnitsSchema,
    sortOrder: z.number().int().min(0).optional(),
  })
  .strict();

export const updateOptionRequestSchema = z
  .object({
    name: nameSchema.optional(),
    priceDeltaMinor: minorUnitsSchema.optional(),
    sortOrder: z.number().int().min(0).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const availabilityRequestSchema = z.object({ available: z.boolean() }).strict();

export const itemAvailabilitySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  categoryName: z.string(),
  active: z.boolean(),
  available: z.boolean(),
});

export const optionAvailabilitySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  groupName: z.string(),
  active: z.boolean(),
  available: z.boolean(),
});

export const availabilityResponseSchema = z.object({
  data: z.object({
    items: z.array(itemAvailabilitySchema),
    options: z.array(optionAvailabilitySchema),
  }),
});

export const availabilityUpdateResponseSchema = z.object({
  data: z.object({ id: z.uuid(), available: z.boolean() }),
});

export type Category = z.infer<typeof categorySchema>;
export type ItemSize = z.infer<typeof itemSizeSchema>;
export type MenuOption = z.infer<typeof menuOptionSchema>;
export type OptionGroup = z.infer<typeof optionGroupSchema>;
export type MenuItem = z.infer<typeof menuItemSchema>;
export type CreateItemRequest = z.infer<typeof createItemRequestSchema>;
export type UpdateItemRequest = z.infer<typeof updateItemRequestSchema>;
export type ItemAvailability = z.infer<typeof itemAvailabilitySchema>;
export type OptionAvailability = z.infer<typeof optionAvailabilitySchema>;
