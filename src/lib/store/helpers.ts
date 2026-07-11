import type { DailyUsageCounter, GatewaySettings, ModelCost, RequestLog, RequestLogQuery } from '../types';
import { localDateKey } from '../utils';

/**
 * 统一计算日志 totalTokens，兼容只回填 input/output 的上游。
 * @param log 请求日志
 */
export function logTotalTokens(log: RequestLog) {
  return log.totalTokens ?? (log.inputTokens ?? 0) + (log.outputTokens ?? 0);
}

/** 创建空的日用量计数器。 */
export function emptyDailyUsageCounter(): DailyUsageCounter {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, requestCount: 0 };
}

/**
 * 把单条日志增量合并到日计数器（不可变返回）。
 * @param current 已有计数；缺省时从 0 开始
 * @param log 新日志
 */
export function addToDailyCounter(current: DailyUsageCounter | undefined, log: RequestLog): DailyUsageCounter {
  const base = current ?? emptyDailyUsageCounter();
  return {
    inputTokens: base.inputTokens + (log.inputTokens ?? 0),
    outputTokens: base.outputTokens + (log.outputTokens ?? 0),
    totalTokens: base.totalTokens + logTotalTokens(log),
    requestCount: base.requestCount + 1,
  };
}

/**
 * 就地更新全局日用量。
 * @sideEffect 修改 `dailyUsage` 映射
 */
export function applyLogToDailyUsage(dailyUsage: Record<string, DailyUsageCounter>, log: RequestLog) {
  const dateKey = log.createdAt.slice(0, 10);
  dailyUsage[dateKey] = addToDailyCounter(dailyUsage[dateKey], log);
}

/**
 * 就地更新客户端日用量；无 clientId 时直接返回。
 * @sideEffect 修改 `clientDailyUsage` 嵌套映射
 */
export function applyLogToClientDailyUsage(
  clientDailyUsage: Record<string, Record<string, DailyUsageCounter>>,
  log: RequestLog,
) {
  if (!log.clientId) return;
  const dateKey = log.createdAt.slice(0, 10);
  const byClient = clientDailyUsage[dateKey] ?? {};
  byClient[log.clientId] = addToDailyCounter(byClient[log.clientId], log);
  clientDailyUsage[dateKey] = byClient;
}

/**
 * 就地更新租户日用量；无 tenantId 时直接返回。
 * @sideEffect 修改 `tenantDailyUsage` 嵌套映射
 */
export function applyLogToTenantDailyUsage(
  tenantDailyUsage: Record<string, Record<string, DailyUsageCounter>>,
  log: RequestLog,
) {
  if (!log.tenantId) return;
  const dateKey = log.createdAt.slice(0, 10);
  const byTenant = tenantDailyUsage[dateKey] ?? {};
  byTenant[log.tenantId] = addToDailyCounter(byTenant[log.tenantId], log);
  tenantDailyUsage[dateKey] = byTenant;
}

/**
 * 在内存日志数组上应用筛选条件（JSON 窗口回退路径使用）。
 * @param logs 新到旧排序的日志
 * @param query 管理端筛选
 */
export function applyLogQuery(logs: RequestLog[], query: RequestLogQuery) {
  const status = query.status ?? 'all';
  const modelQuery = query.model?.trim().toLowerCase();
  const pathQuery = query.path?.trim().toLowerCase();
  const fromTime = query.from ? Date.parse(query.from) : null;
  const toTime = query.to ? Date.parse(query.to) : null;

  return logs.filter((log) => {
    const createdAt = Date.parse(log.createdAt);
    // 请求模型 / 上游模型 / 展示模型任一命中即可
    const model = `${log.requestedModel ?? ''} ${log.upstreamModel ?? ''} ${log.model ?? ''}`.toLowerCase();
    const statusMatched = status === 'all'
      || (status === '2xx' && log.status >= 200 && log.status < 300)
      || (status === '4xx' && log.status >= 400 && log.status < 500)
      || (status === '5xx' && log.status >= 500)
      || (status === 'error' && (Boolean(log.error) || log.status >= 400));

    return statusMatched
      && (!query.providerId || log.providerId === query.providerId)
      && (!query.clientId || log.clientId === query.clientId)
      && (!query.tenantId || log.tenantId === query.tenantId)
      && (!modelQuery || model.includes(modelQuery))
      && (!pathQuery || log.path.toLowerCase().includes(pathQuery))
      && (fromTime === null || Number.isNaN(fromTime) || createdAt >= fromTime)
      && (toTime === null || Number.isNaN(toTime) || createdAt <= toTime);
  });
}

/**
 * 从日志窗口回填某日计数（兼容旧状态缺少 dailyUsage 的情况）。
 */
export function counterFromLogs(logs: RequestLog[], dateKey: string): DailyUsageCounter {
  return logs
    .filter((log) => log.createdAt.startsWith(dateKey))
    .reduce<DailyUsageCounter>((counter, log) => addToDailyCounter(counter, log), emptyDailyUsageCounter());
}

/** 从 ISO 时间取 `YYYY-MM` 月键。 */
export function monthKeyFromIso(value: string) {
  return value.slice(0, 7);
}

/** 精确模型名匹配成本表。 */
export function exactCostForModel(model: string, costs: ModelCost[]) {
  return costs.find((cost) => cost.model === model) ?? null;
}

/**
 * 按百万 token 单价估算成本。
 * @returns estimatedCost 与币种；无法估算时两者均为 null
 */
export function calculateEstimatedCost(
  model: string | null,
  inputTokens: number | null,
  outputTokens: number | null,
  costs: ModelCost[],
) {
  if (!model) return { estimatedCost: null as number | null, costCurrency: null as string | null };
  const cost = exactCostForModel(model, costs);
  if (!cost) return { estimatedCost: null, costCurrency: null };
  const inputCost = ((inputTokens ?? 0) / 1_000_000) * cost.inputPerMillion;
  const outputCost = ((outputTokens ?? 0) / 1_000_000) * cost.outputPerMillion;
  return { estimatedCost: inputCost + outputCost, costCurrency: cost.currency };
}

export type QuotaStatus = {
  dailyTokenLimit: number | null;
  dailySoftLimitRatio: number;
  dailyTokens: number;
  dailyUsageRatio: number | null;
  quotaExceeded: boolean;
  softWarning: boolean;
  quotaDate: string;
  monthlyCostBudget: number | null;
  monthlyEstimatedCost: number;
  monthlyCostRatio: number | null;
  monthlySoftWarning: boolean;
  monthlyCostHardBudget: number | null;
  monthlyHardExceeded: boolean;
  monthKey: string;
};

/**
 * 计算全局日配额与月度成本预算状态。
 * dailyUsage 独立累计，避免 JSON 日志滚动导致低估当天用量。
 */
export function calculateQuotaStatus(input: {
  settings: GatewaySettings;
  logs: RequestLog[];
  dailyUsage: Record<string, DailyUsageCounter>;
}): QuotaStatus {
  const quotaDate = localDateKey();
  // 旧状态缺失 dailyUsage 时，用当前保留日志回填兼容
  const dailyCounter = input.dailyUsage[quotaDate] ?? counterFromLogs(input.logs, quotaDate);
  const dailyTokens = dailyCounter.totalTokens;
  const dailyTokenLimit = input.settings.dailyTokenLimit;
  const dailySoftLimitRatio = input.settings.dailySoftLimitRatio;
  const dailyUsageRatio = dailyTokenLimit && dailyTokenLimit > 0 ? dailyTokens / dailyTokenLimit : null;
  const monthKey = quotaDate.slice(0, 7);
  const monthlyEstimatedCost = input.logs.reduce((sum, log) => {
    if (monthKeyFromIso(log.createdAt) !== monthKey) return sum;
    return sum + (log.estimatedCost ?? 0);
  }, 0);
  const monthlyCostBudget = input.settings.monthlyCostBudget;
  const monthlyCostHardBudget = input.settings.monthlyCostHardBudget;
  const monthlyCostRatio = monthlyCostBudget && monthlyCostBudget > 0 ? monthlyEstimatedCost / monthlyCostBudget : null;
  const monthlyHardRatio = monthlyCostHardBudget && monthlyCostHardBudget > 0 ? monthlyEstimatedCost / monthlyCostHardBudget : null;

  return {
    dailyTokenLimit,
    dailySoftLimitRatio,
    dailyTokens,
    dailyUsageRatio,
    quotaExceeded: Boolean(dailyUsageRatio !== null && dailyUsageRatio >= 1),
    softWarning: Boolean(dailyUsageRatio !== null && dailyUsageRatio >= dailySoftLimitRatio),
    quotaDate,
    monthlyCostBudget,
    monthlyEstimatedCost,
    monthlyCostRatio,
    monthlySoftWarning: Boolean(monthlyCostRatio !== null && monthlyCostRatio >= dailySoftLimitRatio),
    monthlyCostHardBudget,
    monthlyHardExceeded: Boolean(monthlyHardRatio !== null && monthlyHardRatio >= 1),
    monthKey,
  };
}

/**
 * 汇总指定月份、可选模型的预估成本（扫描日志窗口）。
 */
export function calculateMonthlyCost(
  logs: RequestLog[],
  monthKey: string,
  model?: string | null,
) {
  let sum = 0;
  for (const log of logs) {
    if (monthKeyFromIso(log.createdAt) !== monthKey) continue;
    if (model && (log.upstreamModel ?? log.model) !== model) continue;
    sum += log.estimatedCost ?? 0;
  }
  return sum;
}

/**
 * 构造 Drizzle 日配额增量（单次请求 1 条）。
 */
export function usageDeltaFromLog(log: RequestLog): DailyUsageCounter {
  return {
    inputTokens: log.inputTokens ?? 0,
    outputTokens: log.outputTokens ?? 0,
    totalTokens: logTotalTokens(log),
    requestCount: 1,
  };
}
