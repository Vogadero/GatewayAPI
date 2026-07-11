import { parseJsonBody, modelAliasSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 列出 模型别名。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  return Response.json(await store.listAliases());
}

/**
 * 创建 模型别名。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = modelAliasSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const alias = await store.createAlias({ ...parsed.data, providerId: parsed.data.providerId ?? null });
  return Response.json(alias, { status: 201 });
}
