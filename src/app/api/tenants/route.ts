import { parseJsonBody, tenantSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 列出 租户。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  return Response.json(await store.listTenants());
}

/**
 * 创建 租户。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = tenantSchema.safeParse(body.data);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  const tenant = await store.createTenant({
    ...parsed.data,
    dailyTokenLimit: parsed.data.dailyTokenLimit ?? null,
    notes: parsed.data.notes ?? null,
  });
  return Response.json(tenant, { status: 201 });
}
