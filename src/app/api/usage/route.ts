import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 返回本地请求日志中的 token 聚合。只有上游 JSON 响应带 usage 时才会计入 token。
 */
/**
 * 列出 用量汇总。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  return Response.json(await store.usageSummary());
}
