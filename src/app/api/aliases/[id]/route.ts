import { parseJsonBody, modelAliasSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * 更新 模型别名。
 * @requires x-admin-token
 */
export async function PATCH(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = modelAliasSchema.partial().safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const alias = await store.updateAlias(id, parsed.data);
  if (!alias) return Response.json({ error: 'Model alias not found' }, { status: 404 });
  return Response.json(alias);
}

/**
 * 删除 模型别名。
 * @requires x-admin-token
 */
export async function DELETE(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const deleted = await store.deleteAlias(id);
  if (!deleted) return Response.json({ error: 'Model alias not found' }, { status: 404 });
  return Response.json({ ok: true });
}
