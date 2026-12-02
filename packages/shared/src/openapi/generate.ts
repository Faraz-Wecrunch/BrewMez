import './extend-zod.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import type { z } from 'zod';
import {
  addItemSizeRequestSchema,
  authSessionResponseSchema,
  availabilityRequestSchema,
  availabilityResponseSchema,
  availabilityUpdateResponseSchema,
  categoriesResponseSchema,
  categoryResponseSchema,
  categorySchema,
  changePasswordRequestSchema,
  createCategoryRequestSchema,
  createItemRequestSchema,
  createOptionGroupRequestSchema,
  createOptionRequestSchema,
  errorResponseSchema,
  healthResponseSchema,
  itemResponseSchema,
  itemsResponseSchema,
  itemSizeResponseSchema,
  itemSizeSchema,
  loginRequestSchema,
  menuItemSchema,
  menuOptionResponseSchema,
  menuOptionSchema,
  okResponseSchema,
  optionGroupResponseSchema,
  optionGroupsResponseSchema,
  optionGroupSchema,
  reorderCategoriesRequestSchema,
  updateCategoryRequestSchema,
  updateItemRequestSchema,
  updateItemSizeRequestSchema,
  updateOptionGroupRequestSchema,
  updateOptionRequestSchema,
} from './schemas.js';

/** Committed contract, consumed by the web app and checked in CI. */
const CONTRACT_DIR = join(import.meta.dirname, '../../openapi');
const CONTRACT_PATH = join(CONTRACT_DIR, 'openapi.json');

const sessionExample = {
  data: {
    user: {
      id: '7f1c9e2a-4b3d-4c5e-8f6a-1b2c3d4e5f60',
      email: 'owner@pulse.pk',
      name: 'Pulse Owner',
      role: 'owner',
      mustChangePassword: false,
    },
    brand: { id: '3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d', name: 'Pulse Coffee' },
    branches: [{ id: '5e4f3a2b-1c0d-4e8f-9a7b-6c5d4e3f2a1b', name: 'Pulse Gulberg' }],
  },
};

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  const health = registry.register('HealthResponse', healthResponseSchema);
  const error = registry.register('ErrorResponse', errorResponseSchema);
  const loginRequest = registry.register('LoginRequest', loginRequestSchema);
  const changePasswordRequest = registry.register('ChangePasswordRequest', changePasswordRequestSchema);
  const sessionResponse = registry.register('AuthSessionResponse', authSessionResponseSchema);
  const okResponse = registry.register('OkResponse', okResponseSchema);

  const category = registry.register('Category', categorySchema);
  const itemSize = registry.register('ItemSize', itemSizeSchema);
  const menuOption = registry.register('MenuOption', menuOptionSchema);
  const optionGroup = registry.register('OptionGroup', optionGroupSchema);
  const menuItem = registry.register('MenuItem', menuItemSchema);
  const categoriesResponse = registry.register('CategoriesResponse', categoriesResponseSchema);
  const categoryResponse = registry.register('CategoryResponse', categoryResponseSchema);
  const itemsResponse = registry.register('ItemsResponse', itemsResponseSchema);
  const itemResponse = registry.register('ItemResponse', itemResponseSchema);
  const itemSizeResponse = registry.register('ItemSizeResponse', itemSizeResponseSchema);
  const optionGroupsResponse = registry.register('OptionGroupsResponse', optionGroupsResponseSchema);
  const optionGroupResponse = registry.register('OptionGroupResponse', optionGroupResponseSchema);
  const menuOptionResponse = registry.register('MenuOptionResponse', menuOptionResponseSchema);
  const createCategoryRequest = registry.register(
    'CreateCategoryRequest',
    createCategoryRequestSchema,
  );
  const updateCategoryRequest = registry.register(
    'UpdateCategoryRequest',
    updateCategoryRequestSchema,
  );
  const reorderCategoriesRequest = registry.register(
    'ReorderCategoriesRequest',
    reorderCategoriesRequestSchema,
  );
  const createItemRequest = registry.register('CreateItemRequest', createItemRequestSchema);
  const updateItemRequest = registry.register('UpdateItemRequest', updateItemRequestSchema);
  const addItemSizeRequest = registry.register('AddItemSizeRequest', addItemSizeRequestSchema);
  const updateItemSizeRequest = registry.register(
    'UpdateItemSizeRequest',
    updateItemSizeRequestSchema,
  );
  const createOptionGroupRequest = registry.register(
    'CreateOptionGroupRequest',
    createOptionGroupRequestSchema,
  );
  const updateOptionGroupRequest = registry.register(
    'UpdateOptionGroupRequest',
    updateOptionGroupRequestSchema,
  );
  const createOptionRequest = registry.register('CreateOptionRequest', createOptionRequestSchema);
  const updateOptionRequest = registry.register('UpdateOptionRequest', updateOptionRequestSchema);
  const availabilityRequest = registry.register('AvailabilityRequest', availabilityRequestSchema);
  const availabilityResponse = registry.register('AvailabilityResponse', availabilityResponseSchema);
  const availabilityUpdateResponse = registry.register(
    'AvailabilityUpdateResponse',
    availabilityUpdateResponseSchema,
  );

  const categoryExample = {
    id: '0b6f7a8c-1d2e-4f30-9a4b-5c6d7e8f9a0b',
    name: 'Hot Drinks',
    station: 'bar',
    sortOrder: 0,
    active: true,
  };
  const sizeExample = {
    id: '1c7f8a9d-2e3f-4a41-8b5c-6d7e8f9a0b1c',
    itemId: '2d8f9a0e-3f4a-4b52-9c6d-7e8f9a0b1c2d',
    name: 'Regular',
    priceMinor: 52000,
    sortOrder: 0,
    isDefault: true,
    active: true,
  };
  const optionExample = {
    id: '3e9f0a1f-4a5b-4c63-8d7e-8f9a0b1c2d3e',
    groupId: '4f0a1b2c-5b6c-4d74-9e8f-9a0b1c2d3e4f',
    name: 'Oat Milk',
    priceDeltaMinor: 50000,
    sortOrder: 4,
    active: true,
  };
  const optionGroupExample = {
    id: '4f0a1b2c-5b6c-4d74-9e8f-9a0b1c2d3e4f',
    name: 'Milk',
    minSelect: 0,
    maxSelect: 1,
    sortOrder: 0,
    active: true,
    options: [optionExample],
  };
  const itemExample = {
    id: '2d8f9a0e-3f4a-4b52-9c6d-7e8f9a0b1c2d',
    categoryId: categoryExample.id,
    name: 'Cappuccino',
    description: null,
    imageUrl: null,
    sortOrder: 5,
    active: true,
    sizes: [sizeExample],
    optionGroups: [optionGroupExample],
  };

  const json = <T extends z.ZodType>(schema: T, example: unknown) => ({
    content: { 'application/json': { schema, example } },
  });

  registry.registerComponent('securitySchemes', 'staffSession', {
    type: 'apiKey',
    in: 'cookie',
    name: 'ss',
    description: 'Staff session cookie, set by POST /api/s/auth/login.',
  });

  const errorResponse = (
    description: string,
    code: z.infer<typeof errorResponseSchema>['error']['code'],
    message: string,
  ) => ({
    description,
    content: {
      'application/json': { schema: error, example: { error: { code, message } } },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/healthz',
    tags: ['system'],
    summary: 'Health check',
    description: 'Returns ok when the API can reach PostgreSQL.',
    responses: {
      200: {
        description: 'API and database are reachable.',
        content: {
          'application/json': {
            schema: health,
            example: { data: { status: 'ok' } },
          },
        },
      },
      503: {
        description: 'Database unavailable.',
        content: {
          'application/json': {
            schema: error,
            example: { error: { code: 'internal_error', message: 'Database unavailable' } },
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/login',
    tags: ['staff auth'],
    summary: 'Staff login',
    description:
      'Checks email and password, then sets the httpOnly ss session cookie. Five failed ' +
      'attempts lock the account for 15 minutes; 20 attempts per 15 minutes per IP are allowed.',
    request: {
      body: { content: { 'application/json': { schema: loginRequest } } },
    },
    responses: {
      200: {
        description: 'Signed in.',
        content: { 'application/json': { schema: sessionResponse, example: sessionExample } },
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      401: errorResponse('Wrong email or password, or the account is locked.', 'unauthorized', 'Invalid email or password'),
      403: errorResponse('Missing CSRF header or a foreign origin.', 'forbidden', 'Request rejected'),
      429: errorResponse('Too many login attempts from this IP.', 'rate_limited', 'Too many login attempts, try again later'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/logout',
    tags: ['staff auth'],
    summary: 'Staff logout',
    description: 'Revokes the current session and clears the ss cookie.',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Signed out.',
        content: { 'application/json': { schema: okResponse, example: { data: { ok: true } } } },
      },
      401: errorResponse('No valid staff session.', 'unauthorized', 'Sign in required'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/s/auth/me',
    tags: ['staff auth'],
    summary: 'Current staff session',
    description: 'Returns the user, role, brand and the branches this user can work in.',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Current staff session.',
        content: { 'application/json': { schema: sessionResponse, example: sessionExample } },
      },
      401: errorResponse('No valid staff session.', 'unauthorized', 'Sign in required'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/auth/change-password',
    tags: ['staff auth'],
    summary: 'Change own password',
    description:
      'Requires the current password and a new password of at least 10 characters. Clears ' +
      'must_change_password and revokes every other session of the user.',
    security: [{ staffSession: [] }],
    request: {
      body: { content: { 'application/json': { schema: changePasswordRequest } } },
    },
    responses: {
      200: {
        description: 'Password changed.',
        content: { 'application/json': { schema: okResponse, example: { data: { ok: true } } } },
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      401: errorResponse('No valid session, or the current password is wrong.', 'unauthorized', 'Sign in required'),
    },
  });

  const staffErrors = {
    401: errorResponse('No valid staff session.', 'unauthorized', 'Sign in required'),
    403: errorResponse(
      'Role not allowed, or the password must be changed first.',
      'forbidden',
      'You do not have access to this action',
    ),
  };

  registry.registerPath({
    method: 'get',
    path: '/api/a/categories',
    tags: ['admin menu'],
    summary: 'List categories',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Categories in display order.',
        ...json(categoriesResponse, { data: [categoryExample] }),
      },
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/categories',
    tags: ['admin menu'],
    summary: 'Create a category',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: createCategoryRequest } } } },
    responses: {
      201: {
        description: 'Category created.',
        ...json(categoryResponse, { data: categoryExample }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/a/categories/{id}',
    tags: ['admin menu'],
    summary: 'Update a category',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: updateCategoryRequest } } } },
    responses: {
      200: {
        description: 'Category updated.',
        ...json(categoryResponse, { data: categoryExample }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such category in this brand.', 'not_found', 'Category not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/categories/reorder',
    tags: ['admin menu'],
    summary: 'Reorder categories',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: reorderCategoriesRequest } } } },
    responses: {
      200: {
        description: 'Categories in their new order.',
        ...json(categoriesResponse, { data: [categoryExample] }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('An id is not a category of this brand.', 'not_found', 'Category not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/a/items',
    tags: ['admin menu'],
    summary: 'List items with sizes and option groups',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Every item of the brand.',
        ...json(itemsResponse, { data: [itemExample] }),
      },
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/items',
    tags: ['admin menu'],
    summary: 'Create an item with at least one size',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: createItemRequest } } } },
    responses: {
      201: { description: 'Item created.', ...json(itemResponse, { data: itemExample }) },
      400: errorResponse(
        'Body failed validation, or more than one size is marked default.',
        'validation_failed',
        'Invalid request',
      ),
      404: errorResponse('No such category in this brand.', 'not_found', 'Category not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/a/items/{id}',
    tags: ['admin menu'],
    summary: 'Read one item',
    security: [{ staffSession: [] }],
    responses: {
      200: { description: 'The item.', ...json(itemResponse, { data: itemExample }) },
      404: errorResponse('No such item in this brand.', 'not_found', 'Item not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/a/items/{id}',
    tags: ['admin menu'],
    summary: 'Update an item and its attached option groups',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: updateItemRequest } } } },
    responses: {
      200: { description: 'Item updated.', ...json(itemResponse, { data: itemExample }) },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse(
        'No such item, category or option group in this brand.',
        'not_found',
        'Item not found',
      ),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/items/{id}/sizes',
    tags: ['admin menu'],
    summary: 'Add a size to an item',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: addItemSizeRequest } } } },
    responses: {
      201: { description: 'Size created.', ...json(itemSizeResponse, { data: sizeExample }) },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such item in this brand.', 'not_found', 'Item not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/a/sizes/{id}',
    tags: ['admin menu'],
    summary: 'Update a size',
    description:
      'A price change writes a price_history row and a menu.price_changed audit row in the ' +
      'same transaction.',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: updateItemSizeRequest } } } },
    responses: {
      200: { description: 'Size updated.', ...json(itemSizeResponse, { data: sizeExample }) },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such size in this brand.', 'not_found', 'Size not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/a/option-groups',
    tags: ['admin menu'],
    summary: 'List option groups with their options',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Option groups in display order.',
        ...json(optionGroupsResponse, { data: [optionGroupExample] }),
      },
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/option-groups',
    tags: ['admin menu'],
    summary: 'Create an option group',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: createOptionGroupRequest } } } },
    responses: {
      201: {
        description: 'Option group created.',
        ...json(optionGroupResponse, { data: optionGroupExample }),
      },
      400: errorResponse(
        'Body failed validation, or minSelect exceeds maxSelect.',
        'validation_failed',
        'Invalid request',
      ),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/a/option-groups/{id}',
    tags: ['admin menu'],
    summary: 'Update an option group',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: updateOptionGroupRequest } } } },
    responses: {
      200: {
        description: 'Option group updated.',
        ...json(optionGroupResponse, { data: optionGroupExample }),
      },
      400: errorResponse(
        'Body failed validation, or minSelect exceeds maxSelect.',
        'validation_failed',
        'Invalid request',
      ),
      404: errorResponse('No such option group in this brand.', 'not_found', 'Option group not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/a/option-groups/{id}/options',
    tags: ['admin menu'],
    summary: 'Add an option to a group',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: createOptionRequest } } } },
    responses: {
      201: {
        description: 'Option created.',
        ...json(menuOptionResponse, { data: optionExample }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such option group in this brand.', 'not_found', 'Option group not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/a/options/{id}',
    tags: ['admin menu'],
    summary: 'Update an option',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: updateOptionRequest } } } },
    responses: {
      200: { description: 'Option updated.', ...json(menuOptionResponse, { data: optionExample }) },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such option in this brand.', 'not_found', 'Option not found'),
      ...staffErrors,
    },
  });

  // Availability is per branch; R1 has one branch per brand.
  registry.registerPath({
    method: 'post',
    path: '/api/s/items/{id}/availability',
    tags: ['availability'],
    summary: 'Mark an item sold out or available',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: availabilityRequest } } } },
    responses: {
      200: {
        description: 'Availability stored for the staff member’s branch.',
        ...json(availabilityUpdateResponse, {
          data: { id: itemExample.id, available: false },
        }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such item in this brand.', 'not_found', 'Item not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/s/options/{id}/availability',
    tags: ['availability'],
    summary: 'Mark an option sold out or available',
    security: [{ staffSession: [] }],
    request: { body: { content: { 'application/json': { schema: availabilityRequest } } } },
    responses: {
      200: {
        description: 'Availability stored for the staff member’s branch.',
        ...json(availabilityUpdateResponse, {
          data: { id: optionExample.id, available: false },
        }),
      },
      400: errorResponse('Body failed validation.', 'validation_failed', 'Invalid request'),
      404: errorResponse('No such option in this brand.', 'not_found', 'Option not found'),
      ...staffErrors,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/s/availability',
    tags: ['availability'],
    summary: 'List item and option availability',
    description: 'Supports a q search on the name. No stored row means available.',
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'Items and options with their current availability.',
        ...json(availabilityResponse, {
          data: {
            items: [
              {
                id: itemExample.id,
                name: itemExample.name,
                categoryName: categoryExample.name,
                active: true,
                available: false,
              },
            ],
            options: [
              {
                id: optionExample.id,
                name: optionExample.name,
                groupName: optionGroupExample.name,
                active: true,
                available: true,
              },
            ],
          },
        }),
      },
      400: errorResponse('Query failed validation.', 'validation_failed', 'Invalid request'),
      ...staffErrors,
    },
  });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'BrewMez API',
      version: '1.0.0',
      description: 'R1 API. Every error uses the ErrorResponse envelope.',
    },
  });
}

export function formatOpenApiDocument(document: unknown): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export async function generateOpenApiFile(): Promise<string> {
  await mkdir(CONTRACT_DIR, { recursive: true });
  await writeFile(CONTRACT_PATH, formatOpenApiDocument(buildOpenApiDocument()), 'utf8');
  return CONTRACT_PATH;
}

export async function checkOpenApiFile(): Promise<void> {
  const expected = formatOpenApiDocument(buildOpenApiDocument());
  const actual = await readFile(CONTRACT_PATH, 'utf8');
  if (actual !== expected) {
    throw new Error('openapi.json is out of date. Run npm run openapi:generate.');
  }
}

const isCli = process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isCli) {
  if (process.argv.includes('--check')) {
    await checkOpenApiFile();
    console.log('openapi.json is in sync');
  } else {
    console.log(`wrote ${await generateOpenApiFile()}`);
  }
}
