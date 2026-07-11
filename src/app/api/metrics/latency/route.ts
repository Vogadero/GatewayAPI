import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 按 endpoint 聚合最近日志延迟，供 Dashboard 看板展示。
 * 优先基于当前 JSON 保留窗口；历史跨窗口查询可结合 /api/logs/archive。
 */
/**
 * 列出 延迟指标。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const limit = Math.min(Math.max(Number(searchParams.get('limit') ?? 300), 1), 1000);
  const logs = await store.listLogs({ limit, offset: 0, status: 'all' });

  const byPath = new Map<string, { path: string; count: number; totalMs: number; maxMs: number; errorCount: number }>();
  for (const log of logs) {
    const key = log.path || 'unknown';
    const current = byPath.get(key) ?? { path: key, count: 0, totalMs: 0, maxMs: 0, errorCount: 0 };
    current.count += 1;
    current.totalMs += log.durationMs;
    current.maxMs = Math.max(current.maxMs, log.durationMs);
    if (log.status >= 400 || log.error) current.errorCount += 1;
    byPath.set(key, current);
  }

  const endpoints = [...byPath.values()]
    .map((item) => ({
      path: item.path,
      requestCount: item.count,
      averageLatencyMs: item.count ? Math.round(item.totalMs / item.count) : 0,
      maxLatencyMs: item.maxMs,
      errorCount: item.errorCount,
      errorRate: item.count ? Number((item.errorCount / item.count).toFixed(4)) : 0,
    }))
    .sort((left, right) => right.averageLatencyMs - left.averageLatencyMs);

  return Response.json({
    windowLimit: limit,
    sampleSize: logs.length,
    endpoints,
  });
}
