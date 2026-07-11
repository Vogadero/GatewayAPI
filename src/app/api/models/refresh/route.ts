import { validateAdminAccess } from '@/lib/config';
import { refreshStaleModelCaches } from '@/lib/model-cache-refresh';

export const runtime = 'nodejs';

/**
 * 手动触发服务端模型缓存刷新，便于诊断与运维；force=true 时忽略 TTL。
 */
/**
 * 创建 模型缓存刷新。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const force = searchParams.get('force') === '1' || searchParams.get('force') === 'true';
  const result = await refreshStaleModelCaches(force);
  return Response.json(result);
}
