import { parseJsonBody, modelCostSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 列出 模型成本。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  return Response.json(await store.listCosts());
}

/**
 * 创建 模型成本。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = modelCostSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const cost = await store.createCost(parsed.data);
  return Response.json(cost, { status: 201 });
}
