import { startModelCacheRefreshScheduler } from '@/lib/model-cache-refresh';

export const runtime = 'nodejs';

// 进程启动时拉起服务端模型缓存刷新调度，不依赖 Dashboard 页面打开
startModelCacheRefreshScheduler();

/**
 * 存活探针；顺带确保后台调度已注册。
 * @returns `{ ok, name }`
 */
export async function GET() {
  return Response.json({ ok: true, name: 'cc-gateway-lite' });
}
