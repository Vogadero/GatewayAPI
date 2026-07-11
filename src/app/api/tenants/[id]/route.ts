import { parseJsonBody, tenantSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * 更新 租户。
 * @requires x-admin-token
 */
export async function PATCH(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;
  const parsed = tenantSchema.partial().safeParse(body.data);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  const updated = await store.updateTenant(id, parsed.data);
  if (!updated) return Response.json({ error: 'Tenant not found' }, { status: 404 });
  return Response.json(updated);
}

/**
 * 删除 租户。
 * @requires x-admin-token
 */
export async function DELETE(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  const { id } = await context.params;
  const deleted = await store.deleteTenant(id);
  if (!deleted) return Response.json({ error: 'Tenant not found' }, { status: 404 });
  return Response.json({ deleted: true });
}
