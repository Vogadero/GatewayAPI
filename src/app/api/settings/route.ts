import { parseJsonBody, settingsSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 读取网关设置。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  return Response.json(await store.getSettings());
}

/**
 * 部分更新设置（zod 校验）。
 * @requires x-admin-token
 * @sideEffect 可能截断日志窗口
 */
export async function PATCH(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = settingsSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  return Response.json(await store.updateSettings(parsed.data));
}
