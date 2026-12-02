import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Must run before any schema is created: zod v4 defines methods per instance.
extendZodWithOpenApi(z);
