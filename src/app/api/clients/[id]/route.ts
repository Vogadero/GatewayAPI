import { clientCredentialSchema, parseJsonBody, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * 更新 客户端凭证。
 * @requires x-admin-token
 */
export async function PATCH(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = clientCredentialSchema.partial().safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { id } = await context.params;
  const updated = await store.updateClient(id, parsed.data);
  if (!updated) return Response.json({ error: 'Client not found' }, { status: 404 });
  return Response.json(updated);
}

/**
 * 删除 客户端凭证。
 * @requires x-admin-token
 */
export async function DELETE(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const deleted = await store.deleteClient(id);
  if (!deleted) return Response.json({ error: 'Client not found' }, { status: 404 });
  return Response.json({ deleted: true });
}
