import { checkProviderHealth } from './provider-health';
import { store } from './store';

let refreshTimer: ReturnType<typeof setInterval> | null = null;
let refreshInFlight = false;

/**
 * 服务端模型缓存后台刷新：不依赖 Dashboard 打开，按 settings.modelCacheRefreshHours 触发。
 * 只对启用且已配置 API Key 的 Provider 执行 /models 检查。
 */
/**
 * 刷新过期或缺失的 /models 缓存。
 * @param force 为 true 时忽略 modelCacheRefreshHours=0 的关闭状态
 * @returns skipped/refreshed/failed 统计；并发调用会 skipped
 * @sideEffect 上游 GET /v1/models 与 saveProviderModelCache
 */
export async function refreshStaleModelCaches(force = false) {
  if (refreshInFlight) return { skipped: true as const, refreshed: 0, failed: 0 };
  refreshInFlight = true;
  try {
    const [settings, providers] = await Promise.all([
      store.getSettings(),
      store.listProviders(),
    ]);
    const hours = settings.modelCacheRefreshHours ?? 0;
    if (!force && (!hours || hours <= 0)) {
      return { skipped: true as const, refreshed: 0, failed: 0 };
    }

    const thresholdMs = Math.max(hours, 0.25) * 60 * 60 * 1000;
    const now = Date.now();
    const summaries = await store.listProviderSummaries();
    const cacheById = new Map(summaries.map((item) => [item.id, item.modelCache]));
    const targets = providers.filter((provider) => {
      if (!provider.enabled || !provider.apiKey) return false;
      const cache = cacheById.get(provider.id);
      if (!cache?.checkedAt) return true;
      const age = now - Date.parse(cache.checkedAt);
      return !Number.isFinite(age) || age >= thresholdMs;
    });

    let refreshed = 0;
    let failed = 0;
    for (const provider of targets) {
      try {
        const result = await checkProviderHealth(provider, 'models');
        if (result.ok && result.models?.length) {
          await store.saveProviderModelCache({
            providerId: provider.id,
            models: result.models,
            checkedAt: result.checkedAt,
          });
          refreshed += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }

    return { skipped: false as const, refreshed, failed, targets: targets.length };
  } finally {
    refreshInFlight = false;
  }
}

/**
 * 进程内轻量调度器：最小 15 分钟节拍，避免设置过小导致上游被打爆。
 */
/**
 * 注册进程内定时器（最小 15 分钟）。幂等；Node 下 unref 避免挂住进程退出。
 * @sideEffect setInterval
 */
export function startModelCacheRefreshScheduler() {
  if (refreshTimer || typeof setInterval === 'undefined') return;
  const tick = () => {
    void refreshStaleModelCaches(false).catch(() => undefined);
  };
  tick();
  refreshTimer = setInterval(tick, 15 * 60 * 1000);
  if (typeof refreshTimer === 'object' && refreshTimer && 'unref' in refreshTimer) {
    try { (refreshTimer as NodeJS.Timeout).unref(); } catch { /* ignore */ }
  }
}
