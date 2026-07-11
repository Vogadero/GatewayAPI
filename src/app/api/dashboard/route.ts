import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * Dashboard 聚合快照：一次请求返回管理面板常用数据，降低 8s 轮询的多次 readState。
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const tenantId = searchParams.get('tenantId')?.trim() || null;
  const logLimit = Math.min(Math.max(Number(searchParams.get('logLimit') ?? 100), 1), 300);

  const [providers, settings, usage, aliases, costs, clients, logs] = await Promise.all([
    store.listProviderSummaries(tenantId),
    store.getSettings(),
    store.usageSummary(),
    store.listAliases(),
    store.listCosts(),
    store.listClients(tenantId),
    store.listLogs({ limit: logLimit, offset: 0, status: 'all' }),
  ]);

  return Response.json({
    providers,
    settings,
    usage,
    aliases,
    costs,
    clients,
    logs,
    page: {
      logLimit,
      returned: logs.length,
      hasMore: logs.length >= logLimit,
    },
    generatedAt: new Date().toISOString(),
  });
}
