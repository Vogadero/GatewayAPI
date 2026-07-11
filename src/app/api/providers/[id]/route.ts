import { parseJsonBody, providerSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * 更新 Provider。
 * @requires x-admin-token
 */
export async function PATCH(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = providerSchema.partial().safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const provider = await store.updateProvider(id, parsed.data);
  if (!provider) return Response.json({ error: 'Provider not found' }, { status: 404 });
  return Response.json(store.toProviderSummary(provider));
}

/**
 * 删除 Provider。
 * @requires x-admin-token
 */
export async function DELETE(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const deleted = await store.deleteProvider(id);
  if (!deleted) return Response.json({ error: 'Provider not found' }, { status: 404 });
  return Response.json({ ok: true });
}
