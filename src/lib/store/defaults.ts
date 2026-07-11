import type { GatewaySettings, UsageSummary } from '../types';
import { localDateKey } from '../utils';

/** JSON 短期日志默认保留条数。 */
export const defaultMaxLogs = 300;

/**
 * 网关默认设置。新字段需同步：
 * - types.GatewaySettings
 * - config.settingsSchema
 * - Dashboard settingsForm
 */
export const defaultSettings: GatewaySettings = {
  routingStrategy: 'priority',
  dailyTokenLimit: null,
  dailySoftLimitRatio: 0.8,
  retryOnRateLimit: false,
  monthlyCostBudget: null,
  monthlyCostHardBudget: null,
  maxLogs: defaultMaxLogs,
  modelCacheRefreshHours: 0,
  clientDailyTokenLimit: null,
  alertWebhookUrl: null,
  alertOnSoftBudget: true,
  alertOnHardBudget: true,
  alertOnHighErrorRate: true,
  alertErrorRateThreshold: 0.3,
  alertChannel: 'webhook',
  alertDingTalkSecret: null,
  alertCooldownMinutes: 10,
  alertQuietHoursStart: null,
  alertQuietHoursEnd: null,
};

/**
 * 构造零值 UsageSummary，供 SSR 与未登录 Dashboard 使用。
 * @returns 不含真实请求聚合的空汇总
 */
export function emptyUsageSummary(): UsageSummary {
  const quotaDate = localDateKey();
  return {
    requestCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCost: 0,
    currency: null,
    dailyTokenLimit: null,
    dailySoftLimitRatio: defaultSettings.dailySoftLimitRatio,
    dailyTokens: 0,
    dailyUsageRatio: null,
    quotaExceeded: false,
    softWarning: false,
    quotaDate,
    monthlyCostBudget: null,
    monthlyEstimatedCost: 0,
    monthlyCostRatio: null,
    monthlySoftWarning: false,
    monthlyCostHardBudget: null,
    monthlyHardExceeded: false,
    monthKey: quotaDate.slice(0, 7),
    clientDailyTokenLimit: null,
    byClient: [],
    byProvider: [],
    byModel: [],
  };
}

/**
 * 规范化日志保留上限到 [100, 2000]。
 * @param settings 当前设置
 */
export function resolveMaxLogs(settings: GatewaySettings) {
  const value = settings.maxLogs ?? defaultMaxLogs;
  if (!Number.isInteger(value)) return defaultMaxLogs;
  return Math.min(2000, Math.max(100, value));
}
