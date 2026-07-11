export type ProviderKind = 'anthropic' | 'openai-compatible';

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  modelPrefixes: string[];
  enabled: boolean;
  isDefault: boolean;
  /** 轻量多租户隔离键；空表示全局默认租户。 */
  tenantId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderModelCache {
  providerId: string;
  models: string[];
  checkedAt: string;
}

export type ProviderSummary = Omit<Provider, 'apiKey'> & {
  hasApiKey: boolean;
  isRuntime?: boolean;
  modelCache?: ProviderModelCache;
};

export interface ProviderHealthResult {
  ok: boolean;
  providerId: string;
  providerName: string;
  kind: ProviderKind;
  status: number | null;
  latencyMs: number;
  message: string;
  checkedAt: string;
  checkMode?: 'inference' | 'models';
  path?: string;
  method?: string;
  models?: string[];
}

export interface RequestLog {
  id: string;
  providerId: string | null;
  providerName: string | null;
  path: string;
  method: string;
  model: string | null;
  requestedModel: string | null;
  upstreamModel: string | null;
  status: number;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  estimatedCost: number | null;
  costCurrency: string | null;
  error: string | null;
  clientId: string | null;
  tenantId: string | null;
  createdAt: string;
}

export interface RequestLogQuery {
  limit?: number;
  offset?: number;
  status?: 'all' | '2xx' | '4xx' | '5xx' | 'error';
  providerId?: string | null;
  model?: string | null;
  path?: string | null;
  clientId?: string | null;
  tenantId?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface RequestLogPage {
  limit: number;
  offset: number;
  returned: number;
  hasMore: boolean;
}

export interface RequestLogPageResponse {
  logs: RequestLog[];
  page: RequestLogPage;
}

export interface ModelAlias {
  id: string;
  name: string;
  targetModel: string;
  providerId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelCost {
  id: string;
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  currency: string;
  /** 模型月度成本硬预算；达到后拦截相关请求。 */
  monthlyBudget: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClientCredential {
  id: string;
  name: string;
  token: string;
  clientId: string;
  dailyTokenLimit: number | null;
  enabled: boolean;
  /** 轻量多租户隔离键；空表示全局默认租户。 */
  tenantId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ClientCredentialSummary = Omit<ClientCredential, 'token'> & {
  hasToken: boolean;
  tokenPreview: string;
};

export interface GatewaySettings {
  routingStrategy: 'priority' | 'round-robin';
  dailyTokenLimit: number | null;
  dailySoftLimitRatio: number;
  /** 是否允许上游 429 参与同类 Provider fallback；默认 false，避免限流请求重复扣费。 */
  retryOnRateLimit: boolean;
  /** 每月预估成本软预算；达到后仅告警，不硬拦截请求。 */
  monthlyCostBudget: number | null;
  /** 全局月度成本硬预算；达到后拦截全部代理请求。 */
  monthlyCostHardBudget: number | null;
  /** 本地 JSON 日志最多保留条数，范围 100-2000。 */
  maxLogs: number;
  /** 模型缓存自动刷新间隔（小时）；0 表示仅手动刷新。 */
  modelCacheRefreshHours: number;
  /** 每个客户端的每日 Token 硬上限；null 表示不按客户端限额。 */
  clientDailyTokenLimit: number | null;
  /** Webhook 告警地址；为空时不发送。 */
  alertWebhookUrl: string | null;
  /** 软预算触发 Webhook。 */
  alertOnSoftBudget: boolean;
  /** 硬预算触发 Webhook。 */
  alertOnHardBudget: boolean;
  /** 最近窗口错误率过高时触发 Webhook。 */
  alertOnHighErrorRate: boolean;
  /** 错误率阈值（0-1）。 */
  alertErrorRateThreshold: number;
  /** 告警通道：通用 webhook / 钉钉机器人 / 邮件中继 webhook。 */
  alertChannel: 'webhook' | 'dingtalk' | 'email-webhook' | 'smtp';
  /** 钉钉加签 secret；仅 dingtalk 通道可选。 */
  alertDingTalkSecret: string | null;
  /** 告警冷却分钟，默认 10。 */
  alertCooldownMinutes: number;
  /** 静默开始小时（0-23）；与 end 同时配置时生效。 */
  alertQuietHoursStart: number | null;
  /** 静默结束小时（0-23，不含）；可跨午夜。 */
  alertQuietHoursEnd: number | null;
}

export interface UsageSummary {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCost: number;
  currency: string | null;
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
  clientDailyTokenLimit: number | null;
  byClient: Array<{
    clientId: string;
    requestCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCost: number;
    currency: string | null;
  }>;
  byProvider: Array<{
    providerId: string | null;
    providerName: string;
    requestCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCost: number;
    currency: string | null;
  }>;
  byModel: Array<{
    model: string;
    requestCount: number;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCost: number;
    currency: string | null;
    monthlyBudget: number | null;
    budgetExceeded: boolean;
  }>;
}

export interface DailyUsageCounter {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  requestCount: number;
}

export interface Tenant {
  id: string;
  name: string;
  dailyTokenLimit: number | null;
  enabled: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TenantInput {
  id?: string;
  name: string;
  dailyTokenLimit?: number | null;
  enabled?: boolean;
  notes?: string | null;
}

export interface AuditEvent {
  id: string;
  tenantId: string | null;
  actor: string;
  action: string;
  detail: string | null;
  createdAt: string;
}

export interface GatewayState {
  providers: Provider[];
  logs: RequestLog[];
  aliases: ModelAlias[];
  costs: ModelCost[];
  clients: ClientCredential[];
  tenants: Tenant[];
  settings: GatewaySettings;
  roundRobin: Record<string, number>;
  dailyUsage: Record<string, DailyUsageCounter>;
  clientDailyUsage: Record<string, Record<string, DailyUsageCounter>>;
  tenantDailyUsage: Record<string, Record<string, DailyUsageCounter>>;
  modelCaches: Record<string, ProviderModelCache>;
}

export interface ProviderInput {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  modelPrefixes?: string[];
  enabled?: boolean;
  tenantId?: string | null;
}

export type ModelAliasInput = Omit<ModelAlias, 'id' | 'createdAt' | 'updatedAt'>;
export type ModelCostInput = {
  model: string;
  inputPerMillion: number;
  outputPerMillion: number;
  currency: string;
  monthlyBudget?: number | null;
};
export type ClientCredentialInput = {
  name: string;
  clientId?: string;
  token?: string;
  dailyTokenLimit?: number | null;
  enabled?: boolean;
  tenantId?: string | null;
};
