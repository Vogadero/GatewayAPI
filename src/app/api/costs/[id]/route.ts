import { parseJsonBody, modelCostSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * 更新 模型成本。
 * @requires x-admin-token
 */
export async function PATCH(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = modelCostSchema.partial().safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const cost = await store.updateCost(id, parsed.data);
  if (!cost) return Response.json({ error: 'Model cost not found' }, { status: 404 });
  return Response.json(cost);
}

/**
 * 删除 模型成本。
 * @requires x-admin-token
 */
export async function DELETE(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const deleted = await store.deleteCost(id);
  if (!deleted) return Response.json({ error: 'Model cost not found' }, { status: 404 });
  return Response.json({ ok: true });
}
