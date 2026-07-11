'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, Cable, CheckCircle2, Copy, Download, HeartPulse, KeyRound, Pencil, Plus, RefreshCw, Save, Settings, Trash2, Upload, X } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar } from 'recharts';
import { Badge } from '@/components/badge';
import { Card } from '@/components/card';
import { capabilityLabel, capabilitySummary, defaultCapabilityForPath, inferProviderCapabilities, uniqueSorted } from '@/lib/capabilities';
import type { CapabilityMatch, CapabilityMatchStatus, ProviderCapability, ProviderCapabilityKey } from '@/lib/capabilities';
import type { GatewaySettings, ModelAlias, ModelCost, ProviderHealthResult, ProviderKind, ProviderSummary, RequestLog, UsageSummary } from '@/lib/types';

const adminTokenStorageKey = 'cc-gateway-admin-token';
const proxyTokenStorageKey = 'cc-gateway-proxy-token';

const emptyForm = {
  name: '',
  kind: 'anthropic' as ProviderKind,
  baseUrl: 'https://api.anthropic.com',
  apiKey: '',
  defaultModel: 'claude-opus-4-8',
  modelPrefixes: '',
};

const emptyAliasForm = {
  name: '',
  targetModel: '',
  providerId: '',
};

const emptyCostForm = {
  model: '',
  inputPerMillion: '0',
  outputPerMillion: '0',
  currency: 'USD',
};

type ProviderForm = typeof emptyForm;
type AliasForm = typeof emptyAliasForm;
type CostForm = typeof emptyCostForm;
type EnvFormat = 'cmd' | 'powershell' | 'bash' | 'dotenv';
type EnvTarget = 'claude' | 'openai';
type ConnectionStatus = 'idle' | 'ok' | 'error';
type Notice = { type: 'success' | 'error' | 'info'; message: string } | null;
type LogStatusFilter = 'all' | '2xx' | '4xx' | '5xx' | 'error';
type LogTimeRange = 'all' | '1h' | '24h' | '7d' | 'custom';
type DiagnosticStatus = 'ok' | 'warning' | 'error';

type DiagnosticItem = {
  label: string;
  status: DiagnosticStatus;
  detail: string;
};

type DiagnosticReport = {
  checkedAt: string;
  items: DiagnosticItem[];
  suggestions: string[];
};

type LogsPageResponse = {
  logs: RequestLog[];
  page: {
    limit: number;
    offset: number;
    returned: number;
    hasMore: boolean;
  };
};

type RouteSimulationResponse = {
  input?: { endpoint: string; model: string | null; providerId: string | null; hasAnthropicVersion: boolean; requiredCapability?: RouteCapabilityFilter };
  route: { upstreamPath: string; providerKind: ProviderKind | null; providerKindReason: string };
  alias: { matched: boolean; requestedModel: string | null; upstreamModel: string | null; aliasName: string | null; aliasProviderId: string | null };
  capability?: {
    requestedCapability: ProviderCapabilityKey | null;
    status: CapabilityMatchStatus;
    detail: string;
    candidates: Array<{ provider: ProviderSummary; eligible: boolean; filterReason: string; match: CapabilityMatch }>;
    selectedProviderIds: string[];
    rejectedProviderIds: string[];
  };
  selection: { hitProvider: ProviderSummary | null; upstreamModel: string | null; basis: string; basisDetail: string; routingStrategy: GatewaySettings['routingStrategy']; roundRobinPreview: boolean };
  candidates: Array<{ provider: ProviderSummary; rank: number; selected: boolean; match: string; matchedPrefix: string | null; reason: string; capabilityMatch?: CapabilityMatch | null; capabilityEligible?: boolean; capabilityFilterReason?: string }>;
  warnings: string[];
};

type AliasDiagnostic = {
  aliasId: string;
  aliasName: string;
  tone: 'green' | 'amber' | 'red';
  message: string;
};

type RouteCapabilityFilter = 'auto' | 'none' | ProviderCapabilityKey;

type EditingProviderForm = ProviderForm & {
  enabled: boolean;
};

function toEditingForm(provider: ProviderSummary): EditingProviderForm {
  return {
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    apiKey: '',
    defaultModel: provider.defaultModel,
    modelPrefixes: prefixesToText(provider.modelPrefixes),
    enabled: provider.enabled,
  };
}

/** 前缀数组转多行文本。 */
function prefixesToText(prefixes?: string[]) {
  return (prefixes ?? []).join('\n');
}

/** 多行/逗号分隔文本转前缀数组（去重、去空）。 */
function textToPrefixes(value: string) {
  return [...new Set(value.split(/\r?\n|,/).map((prefix) => prefix.trim()).filter(Boolean))];
}

function providerPayload(form: ProviderForm) {
  return {
    ...form,
    modelPrefixes: textToPrefixes(form.modelPrefixes),
  };
}

/** 表单 -> 别名 API body；空 providerId 映射为 null。 */
function aliasPayload(form: AliasForm) {
  return {
    name: form.name.trim(),
    targetModel: form.targetModel.trim(),
    providerId: form.providerId || null,
  };
}

/** 表单 -> 成本 API body。 */
function costPayload(form: CostForm) {
  return {
    model: form.model.trim(),
    inputPerMillion: Number(form.inputPerMillion),
    outputPerMillion: Number(form.outputPerMillion),
    currency: form.currency.trim() || 'USD',
  };
}

/** 格式化金额展示；空值显示 `-`。 */
function formatCurrency(value?: number | null, currency?: string | null) {
  if (!value) return '-';
  return `${value.toFixed(6)} ${currency ?? ''}`.trim();
}

/** 比例转百分比字符串。 */
function ratioPercent(value?: number | null) {
  if (value === null || value === undefined) return '-';
  return `${Math.round(value * 100)}%`;
}

/** HTTP 状态 -> Badge tone。 */
function statusTone(status: number): 'green' | 'amber' | 'red' | 'neutral' {
  if (status >= 500) return 'red';
  if (status >= 400) return 'amber';
  if (status >= 200 && status < 300) return 'green';
  return 'neutral';
}

/** 校验 http(s) URL；失败返回错误文案。 */
function validateUrl(value: string) {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function validateProviderForm(form: ProviderForm, requireApiKey: boolean) {
  if (!form.name.trim()) return '请输入 Provider 名称';
  if (!validateUrl(form.baseUrl)) return '请输入有效的 Base URL';
  if (requireApiKey && !form.apiKey.trim()) return '请输入 API Key';
  if (!form.defaultModel.trim()) return '请输入默认模型';
  return null;
}

/** 别名表单校验。 */
function validateAliasForm(form: AliasForm) {
  if (!form.name.trim()) return '请输入别名模型';
  if (!form.targetModel.trim()) return '请输入目标模型';
  return null;
}

/** 成本表单校验。 */
function validateCostForm(form: CostForm) {
  const input = Number(form.inputPerMillion);
  const output = Number(form.outputPerMillion);
  if (!form.model.trim()) return '请输入模型名称';
  if (!Number.isFinite(input) || input < 0) return 'Input / M 必须是非负数字';
  if (!Number.isFinite(output) || output < 0) return 'Output / M 必须是非负数字';
  if (!form.currency.trim()) return '请输入币种';
  return null;
}

function validateSettingsForm(form: {
  dailyTokenLimit: string;
  dailySoftLimitRatio: string;
  monthlyCostBudget: string;
  monthlyCostHardBudget: string;
  maxLogs: string;
  modelCacheRefreshHours: string;
  clientDailyTokenLimit: string;
  alertWebhookUrl: string;
  alertErrorRateThreshold: string;
}) {
  const limit = form.dailyTokenLimit.trim() ? Number(form.dailyTokenLimit) : null;
  const ratio = Number(form.dailySoftLimitRatio);
  const monthlyBudget = form.monthlyCostBudget.trim() ? Number(form.monthlyCostBudget) : null;
  const monthlyHardBudget = form.monthlyCostHardBudget.trim() ? Number(form.monthlyCostHardBudget) : null;
  const maxLogs = Number(form.maxLogs);
  const refreshHours = Number(form.modelCacheRefreshHours);
  const clientLimit = form.clientDailyTokenLimit.trim() ? Number(form.clientDailyTokenLimit) : null;
  const errorRate = Number(form.alertErrorRateThreshold);
  if (limit !== null && (!Number.isInteger(limit) || limit <= 0)) return '每日 Token 硬上限必须为空或正整数';
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return '软告警比例必须在 0 到 1 之间';
  if (monthlyBudget !== null && (!Number.isFinite(monthlyBudget) || monthlyBudget <= 0)) return '月度成本预算必须为空或正数';
  if (monthlyHardBudget !== null && (!Number.isFinite(monthlyHardBudget) || monthlyHardBudget <= 0)) return '月度成本硬预算必须为空或正数';
  if (!Number.isInteger(maxLogs) || maxLogs < 100 || maxLogs > 2000) return '日志保留条数必须是 100 到 2000 的整数';
  if (!Number.isFinite(refreshHours) || refreshHours < 0 || refreshHours > 168) return '模型缓存自动刷新间隔必须在 0 到 168 小时之间';
  if (clientLimit !== null && (!Number.isInteger(clientLimit) || clientLimit <= 0)) return '客户端每日 Token 上限必须为空或正整数';
  if (form.alertWebhookUrl.trim() && !/^https?:\/\//i.test(form.alertWebhookUrl.trim())) return 'Webhook URL 必须以 http:// 或 https:// 开头';
  if (!Number.isFinite(errorRate) || errorRate < 0 || errorRate > 1) return '错误率阈值必须在 0 到 1 之间';
  return null;
}

/** 预设 Provider 表单模板。 */
function providerTemplate(template: 'anthropic' | 'openai' | 'local' | 'custom'): ProviderForm {
  if (template === 'openai') return { ...emptyForm, name: 'OpenAI 官方', kind: 'openai-compatible', baseUrl: 'https://api.openai.com', defaultModel: 'gpt-4o', modelPrefixes: 'gpt-\no1-\no3-' };
  if (template === 'local') return { ...emptyForm, name: '本地 OpenAI-compatible', kind: 'openai-compatible', baseUrl: 'http://localhost:11434', defaultModel: 'llama3.1', modelPrefixes: 'llama\nqwen\ndeepseek' };
  if (template === 'custom') return { ...emptyForm, name: '自定义代理', kind: 'openai-compatible', baseUrl: 'https://example.com', defaultModel: 'custom-model', modelPrefixes: '' };
  return { ...emptyForm, name: 'Anthropic 官方', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', defaultModel: 'claude-opus-4-8', modelPrefixes: 'claude-' };
}

type ImportPreview = { providers: number; aliases: number; costs: number; hasPlainKeys: boolean } | null;

function previewImportConfig(value: string): ImportPreview {
  if (!value.trim()) return null;
  try {
    const parsed = JSON.parse(value) as { providers?: Array<{ apiKey?: unknown }>; aliases?: unknown[]; costs?: unknown[] };
    const providers = Array.isArray(parsed.providers) ? parsed.providers : [];
    return {
      providers: providers.length,
      aliases: Array.isArray(parsed.aliases) ? parsed.aliases.length : 0,
      costs: Array.isArray(parsed.costs) ? parsed.costs.length : 0,
      hasPlainKeys: providers.some((provider) => typeof provider.apiKey === 'string' && provider.apiKey.trim().length > 0),
    };
  } catch {
    return null;
  }
}

type SetupStep = { done: boolean; title: string; detail: string };

type RequestJsonOptions = RequestInit & { adminToken?: string };

async function requestJson<T>(url: string, init?: RequestJsonOptions): Promise<T> {
  const { adminToken, headers: initHeaders, ...requestInit } = init ?? {};
  const headers = new Headers(initHeaders);
  headers.set('content-type', 'application/json');
  if (adminToken) headers.set('x-admin-token', adminToken);

  const response = await fetch(url, {
    ...requestInit,
    headers,
  });
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return response.json() as Promise<T>;
}

/** 诊断状态 -> Badge tone。 */
function diagnosticTone(status: DiagnosticStatus): 'green' | 'amber' | 'red' {
  if (status === 'ok') return 'green';
  if (status === 'warning') return 'amber';
  return 'red';
}

/** 相对时间展示模型缓存年龄。 */
function formatCacheAge(checkedAt?: string) {
  if (!checkedAt) return '未缓存';
  const ageMs = Date.now() - Date.parse(checkedAt);
  if (!Number.isFinite(ageMs) || ageMs < 0) return '刚刚更新';
  const minutes = Math.floor(ageMs / 60_000);
  if (minutes < 1) return '刚刚更新';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return `${Math.floor(hours / 24)} 天前`;
}

/** 缓存年龄 -> 色调（过旧为 amber）。 */
function modelCacheTone(checkedAt?: string): 'blue' | 'amber' | 'neutral' {
  if (!checkedAt) return 'neutral';
  const ageMs = Date.now() - Date.parse(checkedAt);
  if (!Number.isFinite(ageMs)) return 'neutral';
  return ageMs >= 6 * 60 * 60 * 1000 ? 'amber' : 'blue';
}

/** 能力匹配状态色。 */
function capabilityMatchTone(status: CapabilityMatchStatus): 'green' | 'amber' | 'red' | 'neutral' {
  if (status === 'supported' || status === 'not-required') return 'green';
  if (status === 'unknown') return 'amber';
  return 'red';
}

/** 能力匹配状态中文标签。 */
function capabilityMatchLabel(status: CapabilityMatchStatus) {
  if (status === 'supported') return '能力命中';
  if (status === 'missing') return '能力缺失';
  if (status === 'unknown') return '缓存未知';
  return '未筛选';
}

function CapabilityBadges({ capabilities, emptyLabel }: { capabilities: ProviderCapability[]; emptyLabel?: string }) {
  if (capabilities.length === 0) {
    return emptyLabel ? <span className="inline-flex"><Badge tone="neutral">{emptyLabel}</Badge></span> : null;
  }

  return (
    <span className="inline-flex flex-wrap gap-1" title={`能力标签基于 /models 缓存推断：${capabilitySummary(capabilities)}`}>
      {capabilities.map((capability) => (
        <Badge key={capability.key} tone={capability.tone}>{capability.label}</Badge>
      ))}
    </span>
  );
}

/** 展开展示能力推断证据（模型名等）。 */
function CapabilityEvidenceList({ capabilities }: { capabilities: ProviderCapability[] }) {
  if (capabilities.length === 0) return null;

  return (
    <details className="text-xs text-stone-500">
      <summary className="cursor-pointer">能力证据</summary>
      <div className="mt-1 grid gap-1">
        {capabilities.map((capability) => (
          <div className="flex flex-wrap items-center gap-1" key={capability.key}>
            <Badge tone={capability.tone}>{capability.label}</Badge>
            {capability.evidence.length
              ? capability.evidence.map((item) => <code className="rounded bg-stone-50 px-1" key={item}>{item}</code>)
              : <span>由 Provider 类型推断</span>}
          </div>
        ))}
      </div>
    </details>
  );
}

/** 路由模拟中的能力匹配摘要。 */
function CapabilityMatchSummary({ match }: { match?: CapabilityMatch | null }) {
  if (!match) return null;

  return (
    <div className="grid gap-1 text-xs text-stone-500" title={match.evidence.length ? `证据：${match.evidence.join('、')}` : match.detail}>
      <span className="inline-flex flex-wrap items-center gap-1">
        <Badge tone={capabilityMatchTone(match.status)}>{capabilityMatchLabel(match.status)}</Badge>
        {match.requiredCapability ? <span>{capabilityLabel(match.requiredCapability)}</span> : null}
        {match.evidence.map((item) => <code className="rounded bg-white px-1" key={item}>{item}</code>)}
      </span>
      <span>{match.detail}</span>
    </div>
  );
}

export function Dashboard({
  initialProviders,
  initialLogs,
  initialUsage,
  initialSettings,
  initialAliases,
  initialCosts,
}: {
  initialProviders: ProviderSummary[];
  initialLogs: RequestLog[];
  initialUsage: UsageSummary;
  initialSettings: GatewaySettings;
  initialAliases: ModelAlias[];
  initialCosts: ModelCost[];
}) {
  const [providers, setProviders] = useState(initialProviders);
  const [logs, setLogs] = useState(initialLogs);
  const [usage, setUsage] = useState<UsageSummary>(initialUsage);
  const [settingsState, setSettingsState] = useState<GatewaySettings>(initialSettings);
  const [settingsForm, setSettingsForm] = useState({
    routingStrategy: initialSettings.routingStrategy,
    dailyTokenLimit: initialSettings.dailyTokenLimit?.toString() ?? '',
    dailySoftLimitRatio: initialSettings.dailySoftLimitRatio.toString(),
    retryOnRateLimit: initialSettings.retryOnRateLimit ?? false,
    monthlyCostBudget: initialSettings.monthlyCostBudget?.toString() ?? '',
    monthlyCostHardBudget: initialSettings.monthlyCostHardBudget?.toString() ?? '',
    maxLogs: String(initialSettings.maxLogs ?? 300),
    modelCacheRefreshHours: String(initialSettings.modelCacheRefreshHours ?? 0),
    clientDailyTokenLimit: initialSettings.clientDailyTokenLimit?.toString() ?? '',
    alertWebhookUrl: initialSettings.alertWebhookUrl ?? '',
    alertOnSoftBudget: initialSettings.alertOnSoftBudget ?? true,
    alertOnHardBudget: initialSettings.alertOnHardBudget ?? true,
    alertOnHighErrorRate: initialSettings.alertOnHighErrorRate ?? true,
    alertErrorRateThreshold: String(initialSettings.alertErrorRateThreshold ?? 0.3),
    alertChannel: initialSettings.alertChannel ?? 'webhook',
    alertDingTalkSecret: initialSettings.alertDingTalkSecret ?? '',
    alertCooldownMinutes: String(initialSettings.alertCooldownMinutes ?? 10),
    alertQuietHoursStart: initialSettings.alertQuietHoursStart?.toString() ?? '',
    alertQuietHoursEnd: initialSettings.alertQuietHoursEnd?.toString() ?? '',
  });
  const [tenants, setTenants] = useState<Array<{ id: string; name: string; dailyTokenLimit: number | null; enabled: boolean; notes: string | null }>>([]);
  const [tenantForm, setTenantForm] = useState({ name: '', dailyTokenLimit: '', notes: '' });
  const [auditEvents, setAuditEvents] = useState<Array<{ id: string; tenantId: string | null; actor: string; action: string; detail: string | null; createdAt: string }>>([]);

  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupImportText, setBackupImportText] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [clients, setClients] = useState<Array<{ id: string; name: string; clientId: string; dailyTokenLimit: number | null; enabled: boolean; tokenPreview: string; hasToken: boolean; tenantId?: string | null }>>([]);
  const [clientForm, setClientForm] = useState({ name: '', clientId: '', dailyTokenLimit: '', token: '', tenantId: '' });
  const [createdClientToken, setCreatedClientToken] = useState<string | null>(null);
  const [archiveLogs, setArchiveLogs] = useState<RequestLog[]>([]);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [endpointLatency, setEndpointLatency] = useState<Array<{ path: string; requestCount: number; averageLatencyMs: number; maxLatencyMs: number; errorCount: number; errorRate: number }>>([]);
  const [endpointLatencyBusy, setEndpointLatencyBusy] = useState(false);
  const [aliases, setAliases] = useState(initialAliases);
  const [costs, setCosts] = useState(initialCosts);
  const [form, setForm] = useState(emptyForm);
  const [aliasForm, setAliasForm] = useState(emptyAliasForm);
  const [costForm, setCostForm] = useState(emptyCostForm);
  const [adminToken, setAdminToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checkingProviderId, setCheckingProviderId] = useState<string | null>(null);
  const [healthResults, setHealthResults] = useState<Record<string, ProviderHealthResult>>({});
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [editingForm, setEditingForm] = useState<EditingProviderForm | null>(null);
  const [updatingProviderId, setUpdatingProviderId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingAlias, setSavingAlias] = useState(false);
  const [savingCost, setSavingCost] = useState(false);
  const [proxyToken, setProxyToken] = useState('sk-local-dev');
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [editingAliasForm, setEditingAliasForm] = useState<AliasForm | null>(null);
  const [editingCostId, setEditingCostId] = useState<string | null>(null);
  const [editingCostForm, setEditingCostForm] = useState<CostForm | null>(null);
  const [envFormat, setEnvFormat] = useState<EnvFormat>('powershell');
  const [envTarget, setEnvTarget] = useState<EnvTarget>('claude');
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('idle');
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [checkingAllMode, setCheckingAllMode] = useState<'inference' | 'models' | null>(null);
  const [logStatusFilter, setLogStatusFilter] = useState<LogStatusFilter>('all');
  const [logProviderFilter, setLogProviderFilter] = useState('');
  const [logModelQuery, setLogModelQuery] = useState('');
  const [logPathQuery, setLogPathQuery] = useState('');
  const [logLimit, setLogLimit] = useState(100);
  const [logOffset, setLogOffset] = useState(0);
  const [hasMoreLogs, setHasMoreLogs] = useState(false);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [logTimeRange, setLogTimeRange] = useState<LogTimeRange>('all');
  const [logFrom, setLogFrom] = useState('');
  const [logTo, setLogTo] = useState('');
  const [healthStatus, setHealthStatus] = useState<string | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnosticReport, setDiagnosticReport] = useState<DiagnosticReport | null>(null);
  const [routeEndpoint, setRouteEndpoint] = useState('/v1/messages');
  const [routeModel, setRouteModel] = useState('claude-opus-4-8');
  const [routeProviderId, setRouteProviderId] = useState('');
  const [routeHasAnthropicVersion, setRouteHasAnthropicVersion] = useState(true);
  const [routeCapabilityFilter, setRouteCapabilityFilter] = useState<RouteCapabilityFilter>('auto');
  const [simulatingRoute, setSimulatingRoute] = useState(false);
  const [routeSimulation, setRouteSimulation] = useState<RouteSimulationResponse | null>(null);

  const anthropicDefaultProvider = useMemo(() => providers.find((provider) => provider.kind === 'anthropic' && provider.isDefault), [providers]);
  const openAiDefaultProvider = useMemo(() => providers.find((provider) => provider.kind === 'openai-compatible' && provider.isDefault), [providers]);
  const cachedModelsByProviderId = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const provider of providers) {
      const models = provider.modelCache?.models ?? healthResults[provider.id]?.models ?? [];
      map.set(provider.id, [...new Set(models)].sort());
    }
    return map;
  }, [healthResults, providers]);
  const allCachedModels = useMemo(() => [...new Set(providers.flatMap((provider) => cachedModelsByProviderId.get(provider.id) ?? []))].sort(), [cachedModelsByProviderId, providers]);
  const providerCapabilitiesById = useMemo(() => {
    const map = new Map<string, ProviderCapability[]>();
    for (const provider of providers) {
      map.set(provider.id, inferProviderCapabilities(provider.kind, cachedModelsByProviderId.get(provider.id) ?? []));
    }
    return map;
  }, [cachedModelsByProviderId, providers]);
  function cachedModelsForProvider(providerId: string) {
    return cachedModelsByProviderId.get(providerId) ?? [];
  }
  function capabilitiesForProvider(providerId?: string | null) {
    return providerId ? providerCapabilitiesById.get(providerId) ?? [] : [];
  }
  function cachedModelsForKind(kind: ProviderKind) {
    return [...new Set(providers.filter((provider) => provider.kind === kind).flatMap((provider) => cachedModelsByProviderId.get(provider.id) ?? []))].sort();
  }
  function aliasTargetModelOptions(providerId: string) {
    return providerId ? cachedModelsForProvider(providerId) : allCachedModels;
  }
  function buildAliasDiagnostics(sourceAliases: ModelAlias[], sourceProviders: ProviderSummary[]): AliasDiagnostic[] {
    const nameCounts = new Map<string, number>();
    sourceAliases.forEach((alias) => nameCounts.set(alias.name, (nameCounts.get(alias.name) ?? 0) + 1));
    return sourceAliases.map((alias) => {
      if ((nameCounts.get(alias.name) ?? 0) > 1) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'red', message: '存在重复别名，运行时只会使用第一个匹配项。' };
      }
      if (!alias.providerId) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'green', message: '未绑定 Provider，将按模型和 endpoint 自动选择。' };
      }
      const provider = sourceProviders.find((item) => item.id === alias.providerId);
      if (!provider) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'red', message: '绑定的 Provider 不存在。' };
      }
      if (!provider.enabled) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'red', message: `绑定的 Provider「${provider.name}」已停用。` };
      }
      if (!provider.hasApiKey) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'red', message: `绑定的 Provider「${provider.name}」未配置 API Key。` };
      }
      const cachedModels = provider.modelCache?.models ?? [];
      if (cachedModels.length > 0 && !cachedModels.includes(alias.targetModel)) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'amber', message: `目标模型未出现在「${provider.name}」的 /models 缓存中。` };
      }
      if (cachedModels.length === 0) {
        return { aliasId: alias.id, aliasName: alias.name, tone: 'amber', message: `Provider「${provider.name}」尚无 /models 缓存，无法确认目标模型。` };
      }
      return { aliasId: alias.id, aliasName: alias.name, tone: 'green', message: `绑定 Provider「${provider.name}」可用，目标模型命中缓存。` };
    });
  }
  const aliasDiagnostics = useMemo<AliasDiagnostic[]>(() => buildAliasDiagnostics(aliases, providers), [aliases, providers]);
  const filteredLogs = useMemo(() => logs.filter((log) => {
    const model = `${log.requestedModel ?? ''} ${log.upstreamModel ?? ''} ${log.model ?? ''}`.toLowerCase();
    const path = log.path.toLowerCase();
    const statusMatched = logStatusFilter === 'all'
      || (logStatusFilter === '2xx' && log.status >= 200 && log.status < 300)
      || (logStatusFilter === '4xx' && log.status >= 400 && log.status < 500)
      || (logStatusFilter === '5xx' && log.status >= 500)
      || (logStatusFilter === 'error' && (Boolean(log.error) || log.status >= 400));
    return statusMatched
      && (!logProviderFilter || log.providerId === logProviderFilter)
      && (!logModelQuery.trim() || model.includes(logModelQuery.trim().toLowerCase()))
      && (!logPathQuery.trim() || path.includes(logPathQuery.trim().toLowerCase()));
  }), [logModelQuery, logPathQuery, logProviderFilter, logStatusFilter, logs]);
  const healthSummary = useMemo(() => {
    const results = providers.map((provider) => healthResults[provider.id]).filter(Boolean);
    return {
      ok: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
      unchecked: providers.length - results.length,
    };
  }, [healthResults, providers]);
  const usingDefaultToken = adminToken === 'sk-local-dev' || proxyToken === 'sk-local-dev';
  const setupSteps = useMemo<SetupStep[]>(() => [
    {
      done: Boolean(adminToken && proxyToken && !usingDefaultToken),
      title: '设置本地 Token',
      detail: '建议在 .env.local 中分别设置 LOCAL_GATEWAY_ADMIN_TOKEN 与 LOCAL_GATEWAY_PROXY_TOKEN，避免继续使用开发默认值。',
    },
    {
      done: providers.some((provider) => provider.enabled && provider.hasApiKey),
      title: '添加可用 Provider',
      detail: '至少添加一个启用且已配置 API Key 的 Anthropic 或 OpenAI-compatible Provider。',
    },
    {
      done: providers.length > 0 && healthSummary.unchecked === 0 && healthSummary.failed === 0,
      title: '完成健康检查',
      detail: '对 Provider 执行推理检查或 /models 检查，确认上游凭据与 Base URL 可用。',
    },
    {
      done: aliases.length > 0 || costs.length > 0 || settingsState.dailyTokenLimit !== null,
      title: '配置增强能力',
      detail: '按需配置模型别名、模型成本和每日配额，让路由、用量与成本展示更贴近真实使用。',
    },
  ], [adminToken, aliases.length, costs.length, healthSummary.failed, healthSummary.unchecked, providers, proxyToken, settingsState.dailyTokenLimit, usingDefaultToken]);
  const setupProgress = setupSteps.filter((step) => step.done).length;
  const logSummary = useMemo(() => {
    const total = filteredLogs.length;
    const clientErrors = filteredLogs.filter((log) => log.status >= 400 && log.status < 500).length;
    const serverErrors = filteredLogs.filter((log) => log.status >= 500).length;
    const rateLimited = filteredLogs.filter((log) => log.status === 429).length;
    const errored = filteredLogs.filter((log) => Boolean(log.error) || log.status >= 400).length;
    const averageLatencyMs = total > 0 ? Math.round(filteredLogs.reduce((sum, log) => sum + log.durationMs, 0) / total) : 0;
    return { total, clientErrors, serverErrors, rateLimited, errored, averageLatencyMs };
  }, [filteredLogs]);
  const staleModelCaches = useMemo(() => providers.filter((provider) => modelCacheTone(provider.modelCache?.checkedAt) === 'amber' || !provider.modelCache?.models.length), [providers]);
  const latencyTrend = useMemo(() => {
    const points = filteredLogs
      .slice()
      .reverse()
      .map((log) => ({
        time: new Date(log.createdAt).toLocaleTimeString(),
        durationMs: log.durationMs,
        provider: log.providerName ?? '未知',
      }));
    // 趋势图只取最近窗口，避免 300 条日志把 recharts 压得过密。
    return points.slice(-40);
  }, [filteredLogs]);
  const latencyByProvider = useMemo(() => {
    const groups = new Map<string, { provider: string; total: number; count: number }>();
    for (const log of filteredLogs) {
      const key = log.providerName ?? '未知';
      const current = groups.get(key) ?? { provider: key, total: 0, count: 0 };
      current.total += log.durationMs;
      current.count += 1;
      groups.set(key, current);
    }
    return [...groups.values()]
      .map((item) => ({ provider: item.provider, avgMs: Math.round(item.total / item.count), count: item.count }))
      .sort((left, right) => right.avgMs - left.avgMs)
      .slice(0, 8);
  }, [filteredLogs]);
  const importPreview = useMemo(() => previewImportConfig(importText), [importText]);
  const configuredGatewayUrl = process.env.NEXT_PUBLIC_GATEWAY_URL?.trim();
  const baseUrl = configuredGatewayUrl || (typeof window === 'undefined' ? 'http://localhost:13500' : window.location.origin);
  const quotaPercent = Math.min(Math.round((usage.dailyUsageRatio ?? 0) * 100), 100);
  const simulatedProviderCapabilities = capabilitiesForProvider(routeSimulation?.selection.hitProvider?.id);
  const inferredRouteCapability = defaultCapabilityForPath(routeEndpoint);
  const activeRouteCapability = routeCapabilityFilter === 'auto' ? inferredRouteCapability : routeCapabilityFilter === 'none' ? null : routeCapabilityFilter;

  function authOptions(init?: RequestInit): RequestJsonOptions {
    return { ...init, adminToken };
  }

  function logQueryParams(offset = 0) {
    const params = new URLSearchParams({
      format: 'page',
      limit: String(logLimit),
      offset: String(offset),
      status: logStatusFilter,
    });
    if (logProviderFilter) params.set('providerId', logProviderFilter);
    if (logModelQuery.trim()) params.set('model', logModelQuery.trim());
    if (logPathQuery.trim()) params.set('path', logPathQuery.trim());

    const now = Date.now();
    if (logTimeRange === '1h') params.set('from', new Date(now - 60 * 60 * 1000).toISOString());
    if (logTimeRange === '24h') params.set('from', new Date(now - 24 * 60 * 60 * 1000).toISOString());
    if (logTimeRange === '7d') params.set('from', new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString());
    if (logTimeRange === 'custom') {
      if (logFrom) params.set('from', new Date(logFrom).toISOString());
      if (logTo) params.set('to', new Date(logTo).toISOString());
    }
    return params;
  }

  /**
   * 统一下载 JSON 文件，供脱敏配置导出和日志导出复用。
   */
  function downloadJson(filename: string, data: unknown) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function refresh(showSuccessNotice = false) {
    setRefreshing(true);
    try {
      // 优先使用聚合快照，减少 8 路并行管理接口各自 readState。
      type DashboardSnapshot = {
        providers: ProviderSummary[];
        settings: GatewaySettings;
        usage: UsageSummary;
        aliases: ModelAlias[];
        costs: ModelCost[];
        clients: Array<{ id: string; name: string; clientId: string; dailyTokenLimit: number | null; enabled: boolean; tokenPreview: string; hasToken: boolean; tenantId?: string | null }>;
        logs: RequestLog[];
        page: { logLimit: number; returned: number; hasMore: boolean };
        generatedAt: string;
      };

      const [gatewayHealth, snapshot] = await Promise.all([
        requestJson<{ ok: boolean; name: string }>('/api/health'),
        requestJson<DashboardSnapshot>(`/api/dashboard?logLimit=${logLimit}`, authOptions()),
      ]);

      setProviders(snapshot.providers);
      setLogs(snapshot.logs);
      setLogOffset(snapshot.logs.length);
      setHasMoreLogs(snapshot.page.hasMore);
      setUsage(snapshot.usage);
      setSettingsState(snapshot.settings);
      setAliases(snapshot.aliases);
      setCosts(snapshot.costs);
      setClients(snapshot.clients);
      setSettingsForm({
        routingStrategy: snapshot.settings.routingStrategy,
        dailyTokenLimit: snapshot.settings.dailyTokenLimit?.toString() ?? '',
        dailySoftLimitRatio: snapshot.settings.dailySoftLimitRatio.toString(),
        retryOnRateLimit: snapshot.settings.retryOnRateLimit ?? false,
        monthlyCostBudget: snapshot.settings.monthlyCostBudget?.toString() ?? '',
        monthlyCostHardBudget: snapshot.settings.monthlyCostHardBudget?.toString() ?? '',
        maxLogs: String(snapshot.settings.maxLogs ?? 300),
        modelCacheRefreshHours: String(snapshot.settings.modelCacheRefreshHours ?? 0),
        clientDailyTokenLimit: snapshot.settings.clientDailyTokenLimit?.toString() ?? '',
        alertWebhookUrl: snapshot.settings.alertWebhookUrl ?? '',
        alertOnSoftBudget: snapshot.settings.alertOnSoftBudget ?? true,
        alertOnHardBudget: snapshot.settings.alertOnHardBudget ?? true,
        alertOnHighErrorRate: snapshot.settings.alertOnHighErrorRate ?? true,
        alertErrorRateThreshold: String(snapshot.settings.alertErrorRateThreshold ?? 0.3),
        alertChannel: snapshot.settings.alertChannel ?? 'webhook',
        alertDingTalkSecret: snapshot.settings.alertDingTalkSecret ?? '',
        alertCooldownMinutes: String(snapshot.settings.alertCooldownMinutes ?? 10),
        alertQuietHoursStart: snapshot.settings.alertQuietHoursStart?.toString() ?? '',
        alertQuietHoursEnd: snapshot.settings.alertQuietHoursEnd?.toString() ?? '',
      });

      setConnectionStatus('ok');
      setHealthStatus(gatewayHealth.ok ? gatewayHealth.name : 'health check failed');
      setLastRefreshedAt(snapshot.generatedAt || new Date().toISOString());
      if (showSuccessNotice) setNotice({ type: 'success', message: '数据已刷新' });
    } catch (nextError) {
      setConnectionStatus('error');
      setHealthStatus(null);
      throw nextError;
    } finally {
      setRefreshing(false);
    }
  }

  async function createProvider(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateProviderForm(form, true);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await requestJson<ProviderSummary>('/api/providers', authOptions({ method: 'POST', body: JSON.stringify(providerPayload(form)) }));
      setForm(emptyForm);
      setNotice({ type: 'success', message: 'Provider 已添加' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSaving(false);
    }
  }

  async function setDefaultProvider(id: string) {
    await requestJson<ProviderSummary>(`/api/providers/${id}/default`, authOptions({ method: 'POST' }));
    setNotice({ type: 'success', message: '默认 Provider 已更新' });
    await refresh();
  }

  async function deleteProvider(provider: ProviderSummary) {
    if (!window.confirm(`确认删除 Provider「${provider.name}」？此操作会影响相关路由和别名绑定。`)) return;
    await requestJson(`/api/providers/${provider.id}`, authOptions({ method: 'DELETE' }));
    if (editingProviderId === provider.id) {
      setEditingProviderId(null);
      setEditingForm(null);
    }
    setNotice({ type: 'success', message: `Provider「${provider.name}」已删除` });
    await refresh();
  }

  function startEditingProvider(provider: ProviderSummary) {
    setEditingProviderId(provider.id);
    setEditingForm(toEditingForm(provider));
    setError(null);
  }

  function cancelEditingProvider() {
    setEditingProviderId(null);
    setEditingForm(null);
    setError(null);
  }

  async function updateProvider(id: string) {
    if (!editingForm) return;

    const validationError = validateProviderForm(editingForm, false);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setUpdatingProviderId(id);
    setError(null);
    try {
      // 保留 PATCH API 的字段形状；空 apiKey 表示本次仅更新非敏感配置，不覆盖已保存密钥。
      const { apiKey, ...safeFields } = providerPayload(editingForm);
      const payload = {
        ...safeFields,
        enabled: editingForm.enabled,
        ...(apiKey.trim() ? { apiKey } : {}),
      };
      await requestJson<ProviderSummary>(`/api/providers/${id}`, authOptions({ method: 'PATCH', body: JSON.stringify(payload) }));
      setEditingProviderId(null);
      setEditingForm(null);
      setNotice({ type: 'success', message: 'Provider 已保存' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setUpdatingProviderId(null);
    }
  }

  /**
   * 单 Provider 健康检查。
   * @param mode inference 会消耗极少 token；models 只读列表并写缓存
   */
  async function checkProvider(id: string, mode: 'inference' | 'models' = 'inference') {
    setCheckingProviderId(id);
    setError(null);
    const previousModels = mode === 'models' ? new Set(cachedModelsForProvider(id)) : null;
    try {
      // mode 映射到后端健康检查路径：inference 验证生成链路，models 验证只读模型列表。
      const result = await requestJson<ProviderHealthResult>(`/api/providers/${id}/health?mode=${mode}`, authOptions({ method: 'POST' }));
      setHealthResults((current) => ({ ...current, [id]: result }));
      if (mode === 'models' && result.ok) {
        const nextModels = result.models ?? [];
        const added = nextModels.filter((model) => !previousModels?.has(model));
        const removed = [...(previousModels ?? [])].filter((model) => !nextModels.includes(model));
        const changeSummary = previousModels
          ? added.length || removed.length
            ? `新增 ${added.length}，移除 ${removed.length}${added.length ? `；新增样例 ${added.slice(0, 3).join(', ')}` : ''}`
            : '模型列表无变化'
          : `缓存 ${nextModels.length} 个模型`;
        setNotice({ type: 'success', message: `${result.providerName} 模型缓存已更新：${changeSummary}` });
      } else {
        setNotice({ type: result.ok ? 'success' : 'error', message: `${result.providerName} ${result.ok ? '健康检查通过' : '健康检查异常'}` });
      }
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setCheckingProviderId(null);
    }
  }

  async function checkAllProviders(mode: 'inference' | 'models') {
    setCheckingAllMode(mode);
    setError(null);
    try {
      // 批量检查复用单 Provider 健康检查 API；allSettled 避免单个异常中断整体摘要。
      const results = await Promise.allSettled(providers.map((provider) => requestJson<ProviderHealthResult>(`/api/providers/${provider.id}/health?mode=${mode}`, authOptions({ method: 'POST' }))));
      const nextResults: Record<string, ProviderHealthResult> = {};
      for (const result of results) {
        if (result.status === 'fulfilled') nextResults[result.value.providerId] = result.value;
      }
      setHealthResults((current) => ({ ...current, ...nextResults }));
      const ok = Object.values(nextResults).filter((result) => result.ok).length;
      // allSettled 的 rejected 也代表该 Provider 检查失败，摘要按 Provider 总数兜底，避免低估失败数。
      const failed = providers.length - ok;
      setNotice({ type: failed ? 'error' : 'success', message: `批量检查完成：健康 ${ok}，异常 ${failed}` });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setCheckingAllMode(null);
    }
  }

  async function clearProviderModelCache(provider: ProviderSummary) {
    if (!window.confirm(`确认清理 Provider「${provider.name}」的 /models 缓存？`)) return;
    await requestJson(`/api/providers/${provider.id}/models`, authOptions({ method: 'DELETE' }));
    setHealthResults((current) => {
      const next = { ...current };
      if (next[provider.id]) next[provider.id] = { ...next[provider.id], models: [] };
      return next;
    });
    setNotice({ type: 'success', message: `Provider「${provider.name}」模型缓存已清理` });
    await refresh();
  }

  async function saveSettings() {
    const validationError = validateSettingsForm(settingsForm);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSavingSettings(true);
    setError(null);
    try {
      const payload: Partial<GatewaySettings> = {
        routingStrategy: settingsForm.routingStrategy,
        dailyTokenLimit: settingsForm.dailyTokenLimit.trim() ? Number(settingsForm.dailyTokenLimit) : null,
        dailySoftLimitRatio: Number(settingsForm.dailySoftLimitRatio),
        retryOnRateLimit: settingsForm.retryOnRateLimit,
        monthlyCostBudget: settingsForm.monthlyCostBudget.trim() ? Number(settingsForm.monthlyCostBudget) : null,
        monthlyCostHardBudget: settingsForm.monthlyCostHardBudget.trim() ? Number(settingsForm.monthlyCostHardBudget) : null,
        maxLogs: Number(settingsForm.maxLogs),
        modelCacheRefreshHours: Number(settingsForm.modelCacheRefreshHours),
        clientDailyTokenLimit: settingsForm.clientDailyTokenLimit.trim() ? Number(settingsForm.clientDailyTokenLimit) : null,
        alertWebhookUrl: settingsForm.alertWebhookUrl.trim() || null,
        alertOnSoftBudget: settingsForm.alertOnSoftBudget,
        alertOnHardBudget: settingsForm.alertOnHardBudget,
        alertOnHighErrorRate: settingsForm.alertOnHighErrorRate,
        alertErrorRateThreshold: Number(settingsForm.alertErrorRateThreshold),
        alertChannel: settingsForm.alertChannel as any,
        alertDingTalkSecret: settingsForm.alertDingTalkSecret.trim() || null,
        alertCooldownMinutes: Number(settingsForm.alertCooldownMinutes) || 10,
        alertQuietHoursStart: settingsForm.alertQuietHoursStart.trim() ? Number(settingsForm.alertQuietHoursStart) : null,
        alertQuietHoursEnd: settingsForm.alertQuietHoursEnd.trim() ? Number(settingsForm.alertQuietHoursEnd) : null,
      };

      const nextSettings = await requestJson<GatewaySettings>('/api/settings', authOptions({ method: 'PATCH', body: JSON.stringify(payload) }));
      setSettingsState(nextSettings);
      setNotice({ type: 'success', message: '路由与配额设置已保存' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSavingSettings(false);
    }
  }

  async function createAlias(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateAliasForm(aliasForm);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSavingAlias(true);
    setError(null);
    try {
      await requestJson<ModelAlias>('/api/aliases', authOptions({ method: 'POST', body: JSON.stringify(aliasPayload(aliasForm)) }));
      setAliasForm(emptyAliasForm);
      setNotice({ type: 'success', message: '模型别名已添加' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSavingAlias(false);
    }
  }

  async function deleteAlias(alias: ModelAlias) {
    if (!window.confirm(`确认删除模型别名「${alias.name}」？`)) return;
    await requestJson(`/api/aliases/${alias.id}`, authOptions({ method: 'DELETE' }));
    if (editingAliasId === alias.id) {
      setEditingAliasId(null);
      setEditingAliasForm(null);
    }
    setNotice({ type: 'success', message: `模型别名「${alias.name}」已删除` });
    await refresh();
  }

  function startEditingAlias(alias: ModelAlias) {
    setEditingAliasId(alias.id);
    setEditingAliasForm({ name: alias.name, targetModel: alias.targetModel, providerId: alias.providerId ?? '' });
    setError(null);
  }

  function cancelEditingAlias() {
    setEditingAliasId(null);
    setEditingAliasForm(null);
    setError(null);
  }

  async function updateAlias(id: string) {
    if (!editingAliasForm) return;

    const validationError = validateAliasForm(editingAliasForm);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSavingAlias(true);
    setError(null);
    try {
      await requestJson<ModelAlias>(`/api/aliases/${id}`, authOptions({ method: 'PATCH', body: JSON.stringify(aliasPayload(editingAliasForm)) }));
      setEditingAliasId(null);
      setEditingAliasForm(null);
      setNotice({ type: 'success', message: '模型别名已保存' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSavingAlias(false);
    }
  }

  async function createCost(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateCostForm(costForm);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSavingCost(true);
    setError(null);
    try {
      await requestJson<ModelCost>('/api/costs', authOptions({ method: 'POST', body: JSON.stringify(costPayload(costForm)) }));
      setCostForm(emptyCostForm);
      setNotice({ type: 'success', message: '模型成本配置已添加' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSavingCost(false);
    }
  }

  async function deleteCost(cost: ModelCost) {
    if (!window.confirm(`确认删除模型成本配置「${cost.model}」？`)) return;
    await requestJson(`/api/costs/${cost.id}`, authOptions({ method: 'DELETE' }));
    if (editingCostId === cost.id) {
      setEditingCostId(null);
      setEditingCostForm(null);
    }
    setNotice({ type: 'success', message: `模型成本配置「${cost.model}」已删除` });
    await refresh();
  }

  function startEditingCost(cost: ModelCost) {
    setEditingCostId(cost.id);
    setEditingCostForm({
      model: cost.model,
      inputPerMillion: String(cost.inputPerMillion),
      outputPerMillion: String(cost.outputPerMillion),
      currency: cost.currency,
    });
    setError(null);
  }

  function cancelEditingCost() {
    setEditingCostId(null);
    setEditingCostForm(null);
    setError(null);
  }

  async function updateCost(id: string) {
    if (!editingCostForm) return;

    const validationError = validateCostForm(editingCostForm);
    if (validationError) {
      setError(validationError);
      setNotice({ type: 'error', message: validationError });
      return;
    }

    setSavingCost(true);
    setError(null);
    try {
      await requestJson<ModelCost>(`/api/costs/${id}`, authOptions({ method: 'PATCH', body: JSON.stringify(costPayload(editingCostForm)) }));
      setEditingCostId(null);
      setEditingCostForm(null);
      setNotice({ type: 'success', message: '模型成本配置已保存' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSavingCost(false);
    }
  }

  function updateKind(kind: ProviderKind) {
    setForm((current) => ({
      ...current,
      kind,
      baseUrl: kind === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com',
      defaultModel: kind === 'anthropic' ? 'claude-opus-4-8' : 'gpt-4o',
    }));
  }

  /**
   * 统一生成客户端环境变量片段，避免不同 SDK 的复制入口出现格式漂移。
   */
  function gatewayEnvText(target: EnvTarget, format: EnvFormat) {
    const token = proxyToken || 'sk-local-dev';
    const entries = target === 'claude'
      ? [
        ['ANTHROPIC_BASE_URL', baseUrl],
        ['ANTHROPIC_API_KEY', token],
      ]
      : [
        ['OPENAI_BASE_URL', `${baseUrl}/v1`],
        ['OPENAI_API_KEY', token],
      ];

    if (format === 'cmd') return entries.map(([key, value]) => `set ${key}=${value}`).join('\n');
    if (format === 'powershell') return entries.map(([key, value]) => `$env:${key}="${value}"`).join('\n');
    if (format === 'bash') return entries.map(([key, value]) => `export ${key}="${value}"`).join('\n');
    return entries.map(([key, value]) => `${key}=${value}`).join('\n');
  }

  /**
   * 生成本地服务端 `.env.local` 片段；只写本地网关 token，不包含任何上游 Provider Key。
   */
  function localEnvText() {
    return [
      `LOCAL_GATEWAY_PROXY_TOKEN=${proxyToken || 'sk-local-dev'}`,
      `LOCAL_GATEWAY_ADMIN_TOKEN=${adminToken || 'sk-local-dev'}`,
      'LOCAL_GATEWAY_TOKEN=',
      'GATEWAY_KEY_ENCRYPTION_SECRET=change-me-to-a-long-random-secret',
      `NEXT_PUBLIC_GATEWAY_URL=${baseUrl}`,
    ].join('\n');
  }

  async function copyTextToClipboard(text: string, successMessage: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(successMessage);
    } catch {
      setCopyStatus('复制失败，请手动复制下方内容');
    }
  }

  async function copyGatewayEnv(target: EnvTarget = envTarget, format: EnvFormat = envFormat) {
    await copyTextToClipboard(gatewayEnvText(target, format), `已复制 ${target === 'claude' ? 'Claude Code' : 'OpenAI SDK'} 环境变量`);
  }

  async function copyLocalEnv() {
    await copyTextToClipboard(localEnvText(), '已复制 .env.local 配置片段');
  }

  function saveAdminToken(value: string) {
    setAdminToken(value);
    if (value) window.localStorage.setItem(adminTokenStorageKey, value);
    else window.localStorage.removeItem(adminTokenStorageKey);
  }

  function saveProxyToken(value: string) {
    setProxyToken(value);
    if (value) window.localStorage.setItem(proxyTokenStorageKey, value);
    else window.localStorage.removeItem(proxyTokenStorageKey);
  }

  async function exportConfig() {
    setError(null);
    try {
      const config = await requestJson('/api/config', authOptions());
      downloadJson('cc-gateway-config.redacted.json', config);
      setNotice({ type: 'success', message: '脱敏配置已导出' });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    }
  }

  async function exportEncryptedBackup() {
    if (!backupPassphrase || backupPassphrase.length < 8) {
      setNotice({ type: 'error', message: '加密备份 passphrase 至少 8 位' });
      return;
    }
    setBackupBusy(true);
    setError(null);
    try {
      const result = await requestJson<{ backup: unknown }>('/api/config', authOptions({
        method: 'POST',
        body: JSON.stringify({ mode: 'export-backup', passphrase: backupPassphrase }),
      }));
      downloadJson('cc-gateway-config.encrypted.json', result);
      setNotice({ type: 'success', message: '加密备份已导出（包含可恢复密钥，请妥善保管 passphrase）' });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setBackupBusy(false);
    }
  }

  async function importEncryptedBackup() {
    if (!backupPassphrase) {
      setNotice({ type: 'error', message: '请输入解密 passphrase' });
      return;
    }
    setBackupBusy(true);
    setError(null);
    try {
      const parsed = JSON.parse(backupImportText) as { backup?: unknown; mode?: string };
      const backup = parsed.backup ?? parsed;
      await requestJson('/api/config', authOptions({
        method: 'POST',
        body: JSON.stringify({ mode: 'backup', passphrase: backupPassphrase, backup }),
      }));
      setBackupImportText('');
      setNotice({ type: 'success', message: '加密备份已导入' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setBackupBusy(false);
    }
  }

  async function createClientCredential() {
    if (!clientForm.name.trim()) {
      setNotice({ type: 'error', message: '请输入客户端名称' });
      return;
    }
    setError(null);
    try {
      const created = await requestJson<{ summary: { id: string; name: string; clientId: string; dailyTokenLimit: number | null; enabled: boolean; tokenPreview: string; hasToken: boolean; tenantId?: string | null }; token: string }>('/api/clients', authOptions({
        method: 'POST',
        body: JSON.stringify({
          name: clientForm.name.trim(),
          clientId: clientForm.clientId.trim() || undefined,
          token: clientForm.token.trim() || undefined,
          dailyTokenLimit: clientForm.dailyTokenLimit.trim() ? Number(clientForm.dailyTokenLimit) : null,
          tenantId: clientForm.tenantId.trim() || null,
        }),
      }));
      setCreatedClientToken(created.token);
      setClientForm({ name: '', clientId: '', dailyTokenLimit: '', token: '', tenantId: '' });
      setNotice({ type: 'success', message: '客户端 Token 已创建，请立即复制保存明文 token' });
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    }
  }

  async function deleteClientCredential(id: string, name: string) {
    if (!window.confirm(`确认删除客户端「${name}」？`)) return;
    await requestJson(`/api/clients/${id}`, authOptions({ method: 'DELETE' }));
    setNotice({ type: 'success', message: `客户端「${name}」已删除` });
    await refresh();
  }

  async function queryArchiveLogs() {
    setArchiveBusy(true);
    setError(null);
    try {
      const params = logQueryParams(0);
      params.delete('format');
      const result = await requestJson<{ logs: RequestLog[]; page: { total: number; hasMore: boolean; source: string } }>(`/api/logs/archive?${params.toString()}`, authOptions());
      setArchiveLogs(result.logs);
      setNotice({ type: 'success', message: `SQLite 历史日志：返回 ${result.logs.length} 条 / 共 ${result.page.total} 条` });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setArchiveBusy(false);
    }
  }

  async function loadEndpointLatency() {
    setEndpointLatencyBusy(true);
    setError(null);
    try {
      const result = await requestJson<{ endpoints: Array<{ path: string; requestCount: number; averageLatencyMs: number; maxLatencyMs: number; errorCount: number; errorRate: number }>; sampleSize: number }>(`/api/metrics/latency?limit=${logLimit}`, authOptions());
      setEndpointLatency(result.endpoints);
      setNotice({ type: 'success', message: `Endpoint 延迟看板已更新（样本 ${result.sampleSize}）` });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setEndpointLatencyBusy(false);
    }
  }

  async function triggerServerModelCacheRefresh(force = false) {
    setError(null);
    try {
      const result = await requestJson<{ skipped: boolean; refreshed: number; failed: number; targets?: number }>(`/api/models/refresh?force=${force ? '1' : '0'}`, authOptions({ method: 'POST' }));
      if (result.skipped) {
        setNotice({ type: 'info', message: '服务端缓存刷新已跳过（未配置自动刷新间隔，或正在执行中）' });
      } else {
        setNotice({ type: 'success', message: `服务端缓存刷新完成：成功 ${result.refreshed}，失败 ${result.failed}${typeof result.targets === 'number' ? `，目标 ${result.targets}` : ''}` });
      }
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    }
  }

  function exportLogs() {
    downloadJson('cc-gateway-logs.filtered.json', {
      exportedAt: new Date().toISOString(),
      filters: {
        status: logStatusFilter,
        providerId: logProviderFilter || null,
        model: logModelQuery.trim() || null,
        path: logPathQuery.trim() || null,
        limit: logLimit,
        offset: logOffset,
        timeRange: logTimeRange,
        from: logTimeRange === 'custom' ? logFrom || null : null,
        to: logTimeRange === 'custom' ? logTo || null : null,
      },
      logs: filteredLogs,
    });
    setNotice({ type: 'success', message: `已导出 ${filteredLogs.length} 条日志` });
  }

  async function loadMoreLogs() {
    setLoadingMoreLogs(true);
    setError(null);
    try {
      const nextPage = await requestJson<LogsPageResponse>(`/api/logs?${logQueryParams(logOffset).toString()}`, authOptions());
      setLogs((current) => {
        const existingIds = new Set(current.map((log) => log.id));
        return current.concat(nextPage.logs.filter((log) => !existingIds.has(log.id)));
      });
      setLogOffset((current) => current + nextPage.logs.length);
      setHasMoreLogs(nextPage.page.hasMore);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setLoadingMoreLogs(false);
    }
  }

  /**
   * 一键诊断只读取本地管理接口并执行 /models 健康检查，避免产生推理 token 消耗。
   */
  async function runDiagnostics() {
    setDiagnosing(true);
    setError(null);
    const items: DiagnosticItem[] = [];
    const suggestions: string[] = [];
    let diagnosticProviders = providers;
    let diagnosticAliases = aliases;

    try {
      try {
        const health = await requestJson<{ ok: boolean; name: string }>('/api/health');
        items.push({ label: '网关服务', status: health.ok ? 'ok' : 'error', detail: health.ok ? `服务在线：${health.name}` : '服务健康检查返回异常' });
      } catch (nextError) {
        items.push({ label: '网关服务', status: 'error', detail: nextError instanceof Error ? nextError.message : String(nextError) });
        suggestions.push('确认 `npm run dev` 正在运行，并检查本地端口是否为 13500。');
      }

      try {
        const [nextProviders, nextLogPage, nextUsage, nextAliases] = await Promise.all([
          requestJson<ProviderSummary[]>('/api/providers', authOptions()),
          requestJson<LogsPageResponse>(`/api/logs?${logQueryParams(0).toString()}`, authOptions()),
          requestJson<UsageSummary>('/api/usage', authOptions()),
          requestJson<ModelAlias[]>('/api/aliases', authOptions()),
        ]);
        items.push({ label: '管理端 Token', status: 'ok', detail: `管理接口可访问，读取到 ${nextProviders.length} 个 Provider、${nextAliases.length} 个别名、${nextLogPage.logs.length} 条当前查询日志。` });
        diagnosticProviders = nextProviders;
        diagnosticAliases = nextAliases;
        setProviders(nextProviders);
        setAliases(nextAliases);
        setLogs(nextLogPage.logs);
        setLogOffset(nextLogPage.logs.length);
        setHasMoreLogs(nextLogPage.page.hasMore);
        setUsage(nextUsage);
      } catch (nextError) {
        items.push({ label: '管理端 Token', status: 'error', detail: nextError instanceof Error ? nextError.message : String(nextError) });
        suggestions.push('检查 Dashboard 中的管理端 Token 是否等于服务端 `LOCAL_GATEWAY_ADMIN_TOKEN`，修改 `.env.local` 后需要重启服务。');
      }

      if (usingDefaultToken) {
        items.push({ label: '默认 Token 风险', status: 'warning', detail: '当前页面仍在使用 sk-local-dev，长期使用建议改为自定义随机 token。' });
        suggestions.push('复制 `.env.local` 片段，设置自定义 proxy/admin token，并重启服务后刷新 Dashboard。');
      } else {
        items.push({ label: '默认 Token 风险', status: 'ok', detail: '页面中的管理端 Token 与代理 Token 均非开发默认值。' });
      }

      const enabledProviders = diagnosticProviders.filter((provider) => provider.enabled && provider.hasApiKey);
      if (enabledProviders.length === 0) {
        items.push({ label: 'Provider 配置', status: 'warning', detail: '未发现启用且已配置 API Key 的 Provider。' });
        suggestions.push('至少添加一个 Anthropic 或 OpenAI-compatible Provider，并运行健康检查。');
      } else {
        const results = await Promise.allSettled(enabledProviders.map((provider) => requestJson<ProviderHealthResult>(`/api/providers/${provider.id}/health?mode=models`, authOptions({ method: 'POST' }))));
        const nextHealthResults: Record<string, ProviderHealthResult> = {};
        for (const result of results) {
          if (result.status === 'fulfilled') nextHealthResults[result.value.providerId] = result.value;
        }
        setHealthResults((current) => ({ ...current, ...nextHealthResults }));
        const ok = Object.values(nextHealthResults).filter((result) => result.ok).length;
        const failed = enabledProviders.length - ok;
        items.push({ label: 'Provider /models 检查', status: failed ? 'warning' : 'ok', detail: `可用 ${ok} 个，异常 ${failed} 个；本检查不发起推理请求。` });
        if (failed) suggestions.push('查看 Provider 列表中的 /models 检查结果，重点确认 Base URL、API Key 和上游服务可用性。');

        // /models 检查成功后会写回 modelCache，重新拉取 Provider，避免诊断仍使用旧缓存。
        try {
          const refreshedProviders = await requestJson<ProviderSummary[]>('/api/providers', authOptions());
          diagnosticProviders = refreshedProviders;
          setProviders(refreshedProviders);
        } catch {
          // 若刷新失败，继续基于当前 diagnosticProviders 与本轮 health results 做弱推断。
        }
      }

      const currentAliasDiagnostics = buildAliasDiagnostics(diagnosticAliases, diagnosticProviders);
      const aliasErrors = currentAliasDiagnostics.filter((item) => item.tone === 'red');
      const aliasWarnings = currentAliasDiagnostics.filter((item) => item.tone === 'amber');
      items.push({
        label: '模型别名一致性',
        status: aliasErrors.length ? 'error' : aliasWarnings.length ? 'warning' : 'ok',
        detail: `检查 ${currentAliasDiagnostics.length} 个别名：异常 ${aliasErrors.length} 个，注意 ${aliasWarnings.length} 个。`,
      });
      [...aliasErrors, ...aliasWarnings].slice(0, 5).forEach((item) => suggestions.push(`别名「${item.aliasName}」：${item.message}`));

      const providersWithCapabilityLabels = diagnosticProviders.map((provider) => {
        const models = provider.modelCache?.models ?? [];
        return {
          provider,
          models,
          capabilities: inferProviderCapabilities(provider.kind, models),
        };
      });
      const providersWithCache = providersWithCapabilityLabels.filter((item) => item.models.length > 0);
      const providersWithoutCache = providersWithCapabilityLabels.filter((item) => item.models.length === 0);
      const providersWithoutCapabilities = providersWithCache.filter((item) => item.capabilities.length === 0);
      const capabilityKeys: ProviderCapabilityKey[] = ['vision', 'tools', 'embeddings', 'audio', 'images'];
      const capabilityCoverage = capabilityKeys.map((key) => {
        const matched = providersWithCapabilityLabels
          .filter((item) => item.capabilities.some((capability) => capability.key === key))
          .map((item) => item.provider);
        const ready = matched.filter((provider) => provider.enabled && provider.hasApiKey);
        return { key, matched, ready };
      });
      const missingReadyCapabilities = capabilityCoverage.filter((item) => item.ready.length === 0);
      const capabilityLabels = uniqueSorted(providersWithCache.flatMap((item) => item.capabilities.map((capability) => capability.label)));

      items.push({
        label: 'Provider 能力标签',
        status: providersWithCache.length === 0
          ? 'warning'
          : missingReadyCapabilities.some((item) => item.key === 'embeddings' || item.key === 'audio' || item.key === 'images') || providersWithoutCapabilities.length > 0
            ? 'warning'
            : 'ok',
        detail: providersWithCache.length === 0
          ? '尚无 /models 缓存，无法推断 vision/tools/embeddings/audio/images 等能力标签。'
          : `已缓存 ${providersWithCache.length} 个 Provider，推断标签：${capabilityLabels.length ? capabilityLabels.join('、') : '暂无明确标签'}；无缓存 ${providersWithoutCache.length} 个，未推断出标签 ${providersWithoutCapabilities.length} 个。`,
      });

      capabilityCoverage.forEach((item) => {
        if (item.ready.length > 0) {
          suggestions.push(`${capabilityLabel(item.key)} 推荐 Provider：${item.ready.slice(0, 3).map((provider) => provider.name).join('、')}${item.ready.length > 3 ? ` 等 ${item.ready.length} 个` : ''}。`);
          return;
        }
        if (item.key === 'embeddings' || item.key === 'audio' || item.key === 'images') {
          const pathHint = item.key === 'embeddings' ? 'embeddings' : item.key === 'audio' ? 'audio/*' : 'images/*';
          suggestions.push(`未发现可用于 ${capabilityLabel(item.key)} 路由的启用 Provider；请添加 OpenAI-compatible Provider 并刷新 /models 缓存，否则 /v1/${pathHint} 可能无可用候选。`);
          return;
        }
        suggestions.push(`未从当前缓存推断出 ${capabilityLabel(item.key)} 能力；可刷新 /models 或检查模型命名是否包含对应证据。`);
      });

      if (providersWithoutCache.length > 0) {
        suggestions.push(`以下 Provider 尚无 /models 缓存，能力推断与能力路由证据不足：${providersWithoutCache.slice(0, 5).map((item) => item.provider.name).join('、')}${providersWithoutCache.length > 5 ? ' 等' : ''}。`);
      }
      if (providersWithCache.length === 0) suggestions.push('运行 Provider 的“刷新模型”或“全部刷新模型”，让 Dashboard 从 /models 缓存推断能力标签。');

      items.push({
        label: '最近日志错误',
        status: logSummary.errored > 0 ? 'warning' : 'ok',
        detail: `当前筛选下错误 ${logSummary.errored} 条，4xx ${logSummary.clientErrors} 条，429 ${logSummary.rateLimited} 条，5xx ${logSummary.serverErrors} 条，平均耗时 ${logSummary.averageLatencyMs}ms。`,
      });
      if (logSummary.rateLimited > 0) suggestions.push(`最近出现 429：检查上游额度/限流；当前 429 fallback ${settingsState.retryOnRateLimit ? '已开启' : '默认关闭，可在设置中开启'}。`);
      if (logSummary.serverErrors > 0) suggestions.push('最近出现 5xx：可配置同类备用 Provider，让网络错误或上游 5xx 自动 fallback。');

      const report = { checkedAt: new Date().toISOString(), items, suggestions: [...new Set(suggestions)] };
      setDiagnosticReport(report);
      setNotice({ type: report.items.some((item) => item.status === 'error') ? 'error' : report.items.some((item) => item.status === 'warning') ? 'info' : 'success', message: '一键诊断已完成' });
    } finally {
      // 诊断聚合包含多段异步请求，必须兜底恢复按钮状态，避免单段异常导致 UI 卡住。
      setDiagnosing(false);
    }
  }

  function exportDiagnosticReport() {
    if (!diagnosticReport) return;
    downloadJson('cc-gateway-diagnostic-report.json', diagnosticReport);
    setNotice({ type: 'success', message: '诊断报告已导出' });
  }

  async function simulateRoute() {
    setSimulatingRoute(true);
    setError(null);
    try {
      const result = await requestJson<RouteSimulationResponse>('/api/routing/simulate', authOptions({
        method: 'POST',
        body: JSON.stringify({
          endpoint: routeEndpoint,
          model: routeModel.trim() || null,
          providerId: routeProviderId || null,
          hasAnthropicVersion: routeHasAnthropicVersion,
          requiredCapability: routeCapabilityFilter,
        }),
      }));
      setRouteSimulation(result);
      setNotice({ type: result.selection.hitProvider ? 'success' : 'error', message: result.selection.hitProvider ? '路由模拟完成' : '路由模拟未命中 Provider' });
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setSimulatingRoute(false);
    }
  }

  async function importConfig() {
    setImporting(true);
    setError(null);
    try {
      // 导入 JSON 必须由用户显式粘贴明文 apiKey，脱敏导出文件不会包含可恢复密钥。
      const payload = JSON.parse(importText);
      await requestJson('/api/config', authOptions({ method: 'POST', body: JSON.stringify(payload) }));
      setImportText('');
      await refresh();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
    } finally {
      setImporting(false);
    }
  }

  useEffect(() => {
    setAdminToken(window.localStorage.getItem(adminTokenStorageKey) ?? '');
    setProxyToken(window.localStorage.getItem(proxyTokenStorageKey) ?? 'sk-local-dev');
  }, []);

  useEffect(() => {
    if (!adminToken) return undefined;
    // 页面隐藏时暂停轮询，避免后台标签页空转。
    const tick = () => {
      if (document.visibilityState === 'hidden') return;
      void refresh();
    };
    const timer = window.setInterval(tick, 8000);
    return () => window.clearInterval(timer);
  }, [adminToken]);

  // 模型缓存自动刷新统一由服务端 model-cache-refresh 调度；Dashboard 只展示状态并提供手动/服务端刷新入口。

  return (
    <main className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-4 rounded-3xl bg-stone-950 p-8 text-white shadow-lg md:flex-row md:items-end md:justify-between">
        <div>
          <Badge tone="amber">Local MVP</Badge>
          <h1 className="mt-4 text-4xl font-bold tracking-tight">CC Gateway Lite</h1>
          <p className="mt-3 max-w-2xl text-stone-300">
            本地个人自用 AI Provider 控制台，支持 Provider 管理、Claude Code 代理、模型别名、成本估算、配额与请求日志。
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            className="inline-flex items-center gap-2 rounded-xl border border-stone-700 px-4 py-3 font-medium text-white hover:bg-stone-900"
            onClick={() => void exportConfig()}
          >
            <Download size={18} /> 导出脱敏配置
          </button>
          <button
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-3 font-medium text-white hover:bg-amber-500"
            onClick={() => void copyGatewayEnv('claude')}
          >
            <Copy size={18} /> 复制 Claude Code 环境变量
          </button>
        </div>
      </header>

      {notice ? (
        <Card>
          <div className={`rounded-xl border px-3 py-2 text-sm ${notice.type === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : notice.type === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-200 bg-blue-50 text-blue-700'}`}>
            {notice.message}
          </div>
        </Card>
      ) : null}

      {error ? (
        <Card>
          <pre className="overflow-auto rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</pre>
        </Card>
      ) : null}

      <Card title={`首次使用向导（${setupProgress}/${setupSteps.length}）`}>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-stone-100">
          <div className="h-full bg-emerald-500" style={{ width: `${Math.round((setupProgress / setupSteps.length) * 100)}%` }} />
        </div>
        <div className="grid gap-3 md:grid-cols-4">
          {setupSteps.map((step, index) => (
            <div className={`rounded-2xl border p-4 text-sm ${step.done ? 'border-emerald-200 bg-emerald-50' : 'border-stone-200 bg-white'}`} key={step.title}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <strong>{index + 1}. {step.title}</strong>
                <Badge tone={step.done ? 'green' : 'amber'}>{step.done ? '已完成' : '待完成'}</Badge>
              </div>
              <p className="text-stone-600">{step.detail}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-stone-500">建议顺序：先写入并重启 `.env.local`，再刷新 Dashboard、添加 Provider、运行健康检查，最后复制客户端环境变量并在最近请求日志中确认调用进入网关。</p>
      </Card>

      <Card title="一键诊断">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-stone-600">快速检查网关服务、管理端 Token、Provider `/models`、能力路由证据和最近日志错误；诊断不会发起推理请求。</p>
          <div className="flex flex-wrap gap-2">
            <button className="inline-flex items-center gap-2 rounded-xl bg-stone-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-60" onClick={() => void runDiagnostics()} disabled={diagnosing || !adminToken}>
              <HeartPulse size={16} /> {diagnosing ? '诊断中...' : '运行诊断'}
            </button>
            <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium disabled:opacity-60" onClick={exportDiagnosticReport} disabled={!diagnosticReport}>
              <Download size={16} /> 导出报告
            </button>
          </div>
        </div>
        {diagnosticReport ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_320px]">
            <div className="grid gap-3">
              {diagnosticReport.items.map((item) => (
                <div className="rounded-2xl border border-stone-200 p-4 text-sm" key={item.label}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <strong>{item.label}</strong>
                    <Badge tone={diagnosticTone(item.status)}>{item.status === 'ok' ? '正常' : item.status === 'warning' ? '注意' : '异常'}</Badge>
                  </div>
                  <p className="text-stone-600">{item.detail}</p>
                </div>
              ))}
            </div>
            <div className="rounded-2xl bg-stone-50 p-4 text-sm text-stone-600">
              <p className="font-semibold text-stone-900">建议操作</p>
              <p className="mt-1 text-xs text-stone-500">检查时间：{new Date(diagnosticReport.checkedAt).toLocaleString()}</p>
              {diagnosticReport.suggestions.length ? (
                <ul className="mt-3 list-disc space-y-2 pl-5">
                  {diagnosticReport.suggestions.map((suggestion) => <li key={suggestion}>{suggestion}</li>)}
                </ul>
              ) : (
                <p className="mt-3">当前未发现需要立即处理的问题。</p>
              )}
            </div>
          </div>
        ) : null}
      </Card>

      <Card>
        <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
          <label className="grid gap-1 text-sm font-medium">
            <span className="inline-flex items-center gap-2"><KeyRound size={16} /> 管理端 Token</span>
            <input className="rounded-xl border border-stone-200 px-3 py-2" type="password" value={adminToken} onChange={(event) => saveAdminToken(event.target.value)} placeholder="LOCAL_GATEWAY_ADMIN_TOKEN；未设置时默认为 sk-local-dev" />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            <span className="inline-flex items-center gap-2"><KeyRound size={16} /> 本地代理 Token</span>
            <input className="rounded-xl border border-stone-200 px-3 py-2" type="password" value={proxyToken} onChange={(event) => saveProxyToken(event.target.value)} placeholder="LOCAL_GATEWAY_PROXY_TOKEN；未设置时默认为 sk-local-dev" />
          </label>
          <button className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-4 py-2 font-medium" onClick={() => void refresh(true)} disabled={!adminToken || refreshing}>
            <RefreshCw size={16} /> {refreshing ? '刷新中...' : '使用 Token 刷新'}
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-stone-500">
          <Badge tone={connectionStatus === 'ok' ? 'green' : connectionStatus === 'error' ? 'red' : 'neutral'}>
            {connectionStatus === 'ok' ? '已连接' : connectionStatus === 'error' ? '连接失败' : '未连接'}
          </Badge>
          {healthStatus ? <span>服务：{healthStatus}</span> : null}
          {lastRefreshedAt ? <span>最后刷新：{new Date(lastRefreshedAt).toLocaleString()}</span> : null}
          {usingDefaultToken ? <Badge tone="amber">正在使用默认 token，仅建议本机开发</Badge> : null}
        </div>
        <div className="mt-4 grid gap-3 rounded-2xl bg-stone-50 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <strong>客户端配置</strong>
            <select className="rounded-lg border border-stone-200 px-2 py-1" value={envTarget} onChange={(event) => setEnvTarget(event.target.value as EnvTarget)}>
              <option value="claude">Claude Code</option>
              <option value="openai">OpenAI SDK</option>
            </select>
            <select className="rounded-lg border border-stone-200 px-2 py-1" value={envFormat} onChange={(event) => setEnvFormat(event.target.value as EnvFormat)}>
              <option value="powershell">PowerShell</option>
              <option value="cmd">Windows cmd</option>
              <option value="bash">bash / zsh</option>
              <option value="dotenv">.env</option>
            </select>
            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1" onClick={() => void copyGatewayEnv()}><Copy size={14} /> 复制当前格式</button>
            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1" onClick={() => void copyLocalEnv()}><Copy size={14} /> 复制 .env.local</button>
            {copyStatus ? <span className="text-xs text-emerald-700">{copyStatus}</span> : null}
          </div>
          <pre className="overflow-auto rounded-xl border border-stone-200 bg-white p-3 text-xs">{gatewayEnvText(envTarget, envFormat)}</pre>
          <details className="rounded-xl border border-stone-200 bg-white p-3 text-xs">
            <summary className="cursor-pointer font-medium text-stone-700">查看服务端 .env.local 片段</summary>
            <pre className="mt-3 overflow-auto whitespace-pre-wrap">{localEnvText()}</pre>
          </details>
          <p className="text-xs text-stone-500">如果服务端设置了 LOCAL_GATEWAY_PROXY_TOKEN，请在上方填入同一个代理 Token 后再复制。OpenAI SDK 使用 <code>/v1</code> 作为 Base URL。</p>
        </div>
      </Card>

      {(usage.quotaExceeded || usage.softWarning || usage.monthlySoftWarning) ? (
        <Card>
          <div className={`rounded-2xl border px-4 py-3 text-sm ${usage.quotaExceeded ? 'border-red-200 bg-red-50 text-red-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
            <strong>{usage.quotaExceeded ? '每日 Token 硬上限已触发' : usage.softWarning ? '每日 Token 用量已达到软告警阈值' : '本月成本预算已达到软告警阈值'}</strong>
            <p className="mt-1">
              今日 {usage.dailyTokens} / {usage.dailyTokenLimit ?? '不限额'} tokens（{ratioPercent(usage.dailyUsageRatio)}）。
              本月预估成本 {formatCurrency(usage.monthlyEstimatedCost, usage.currency)} / {usage.monthlyCostBudget ? formatCurrency(usage.monthlyCostBudget, usage.currency) : '不限额'}（{ratioPercent(usage.monthlyCostRatio)}）。
              本地限额按已落库日志近实时统计；并发流式请求会在流结束后回填用量。月度预算仅软告警，不拦截请求。
            </p>
          </div>
        </Card>
      ) : null}

      <section className="grid gap-4 md:grid-cols-4">
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-stone-500">Provider 数</p>
              <p className="mt-2 text-3xl font-bold">{providers.length}</p>
            </div>
            <Cable className="text-amber-600" />
          </div>
        </Card>
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-stone-500">默认 Provider</p>
              <p className="mt-2 text-sm font-semibold">Anthropic：{anthropicDefaultProvider?.name ?? '未配置'}</p>
              <p className="text-sm font-semibold">OpenAI：{openAiDefaultProvider?.name ?? '未配置'}</p>
            </div>
            <CheckCircle2 className="text-emerald-600" />
          </div>
        </Card>
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-stone-500">最近请求 / Tokens</p>
              <p className="mt-2 text-3xl font-bold">{logs.length}</p>
              <p className="text-xs text-stone-500">{usage?.totalTokens ?? 0} total</p>
            </div>
            <Activity className="text-stone-700" />
          </div>
        </Card>
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-stone-500">预估成本</p>
              <p className="mt-2 text-2xl font-bold">{formatCurrency(usage?.estimatedCost, usage?.currency)}</p>
              <p className="text-xs text-stone-500">按模型价格表估算</p>
            </div>
            <Settings className="text-stone-700" />
          </div>
        </Card>
      </section>

      <section className="grid gap-6 lg:grid-cols-[420px_1fr]">
        <Card title="新增 Provider">
          <div className="mb-4 flex flex-wrap gap-2 text-xs">
            <button className="rounded-lg border border-stone-200 px-2 py-1" type="button" onClick={() => setForm(providerTemplate('anthropic'))}>Anthropic 模板</button>
            <button className="rounded-lg border border-stone-200 px-2 py-1" type="button" onClick={() => setForm(providerTemplate('openai'))}>OpenAI 模板</button>
            <button className="rounded-lg border border-stone-200 px-2 py-1" type="button" onClick={() => setForm(providerTemplate('local'))}>本地模型模板</button>
            <button className="rounded-lg border border-stone-200 px-2 py-1" type="button" onClick={() => setForm(providerTemplate('custom'))}>自定义模板</button>
          </div>
          <form className="flex flex-col gap-4" onSubmit={createProvider}>
            <label className="grid gap-1 text-sm font-medium">
              名称
              <input className="rounded-xl border border-stone-200 px-3 py-2" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Anthropic 官方" />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              类型
              <select className="rounded-xl border border-stone-200 px-3 py-2" value={form.kind} onChange={(event) => updateKind(event.target.value as ProviderKind)}>
                <option value="anthropic">Anthropic / Claude Code</option>
                <option value="openai-compatible">OpenAI-compatible</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Base URL
              <input className="rounded-xl border border-stone-200 px-3 py-2" value={form.baseUrl} onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              API Key
              <input className="rounded-xl border border-stone-200 px-3 py-2" type="password" value={form.apiKey} onChange={(event) => setForm({ ...form, apiKey: event.target.value })} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              默认模型
              <input className="rounded-xl border border-stone-200 px-3 py-2" list="provider-default-model-options" value={form.defaultModel} onChange={(event) => setForm({ ...form, defaultModel: event.target.value })} />
              <datalist id="provider-default-model-options">
                {cachedModelsForKind(form.kind).map((model) => <option key={model} value={model} />)}
              </datalist>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              模型前缀路由（每行或逗号分隔）
              <textarea className="min-h-20 rounded-xl border border-stone-200 px-3 py-2 font-mono text-xs" value={form.modelPrefixes} onChange={(event) => setForm({ ...form, modelPrefixes: event.target.value })} placeholder="claude-\ngpt-4" />
            </label>
            {error ? null : null}
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-3 font-medium text-white hover:bg-stone-800 disabled:opacity-60" disabled={saving || !adminToken}>
              <Plus size={18} /> {saving ? '保存中...' : '添加 Provider'}
            </button>
          </form>
        </Card>

        <Card title="Provider 列表">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
              <Badge tone="green">健康 {healthSummary.ok}</Badge>
              <Badge tone={healthSummary.failed ? 'red' : 'neutral'}>异常 {healthSummary.failed}</Badge>
              <Badge tone="neutral">未检查 {healthSummary.unchecked}</Badge>
              {staleModelCaches.length > 0 ? <Badge tone="amber">缓存需关注 {staleModelCaches.length}</Badge> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm" onClick={() => void checkAllProviders('inference')} disabled={!adminToken || Boolean(checkingAllMode) || providers.length === 0}>
                <HeartPulse size={16} /> {checkingAllMode === 'inference' ? '批量检查中...' : '全部推理检查'}
              </button>
              <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm" onClick={() => void checkAllProviders('models')} disabled={!adminToken || Boolean(checkingAllMode) || providers.length === 0}>
                <HeartPulse size={16} /> {checkingAllMode === 'models' ? '批量检查中...' : '全部刷新模型'}
              </button>
              <button
                className="inline-flex items-center gap-2 rounded-xl border border-amber-200 px-3 py-2 text-sm text-amber-800 disabled:opacity-60"
                onClick={() => void Promise.allSettled(staleModelCaches.map((provider) => checkProvider(provider.id, 'models')))}
                disabled={!adminToken || Boolean(checkingAllMode) || staleModelCaches.length === 0}
                title="刷新过期或缺失 /models 缓存的 Provider"
              >
                <RefreshCw size={16} /> 刷新过期缓存
              </button>
              <button
                className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm disabled:opacity-60"
                onClick={() => void triggerServerModelCacheRefresh(true)}
                disabled={!adminToken}
                title="触发服务端后台缓存刷新（不依赖页面打开）"
              >
                <RefreshCw size={16} /> 服务端刷新缓存
              </button>
              <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm" onClick={() => void refresh(true)} disabled={!adminToken || refreshing}>
                <RefreshCw size={16} /> 刷新
              </button>
            </div>
          </div>
          {staleModelCaches.length > 0 ? (
            <div className="mb-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              有 {staleModelCaches.length} 个 Provider 模型缓存较旧或缺失：{staleModelCaches.slice(0, 4).map((provider) => provider.name).join('、')}{staleModelCaches.length > 4 ? ' 等' : ''}。过期缓存仍可作为输入建议，但能力路由证据可能漂移。
            </div>
          ) : null}
          <div className="overflow-auto rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500">
                <tr>
                  <th className="p-3">名称</th>
                  <th className="p-3">类型</th>
                  <th className="p-3">模型 / 路由</th>
                  <th className="p-3">状态</th>
                  <th className="p-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((provider) => {
                  const health = healthResults[provider.id];
                  const isChecking = checkingProviderId === provider.id;
                  const isEditing = editingProviderId === provider.id && editingForm;
                  const isUpdating = updatingProviderId === provider.id;
                  const capabilities = capabilitiesForProvider(provider.id);
                  return (
                    <tr className="border-t border-stone-100 align-top" key={provider.id}>
                      <td className="p-3 font-medium">
                        {isEditing ? (
                          <input className="w-full rounded-lg border border-stone-200 px-2 py-1" value={editingForm.name} onChange={(event) => setEditingForm({ ...editingForm, name: event.target.value })} />
                        ) : (
                          provider.name
                        )}
                      </td>
                      <td className="p-3">
                        {isEditing ? (
                          <select className="w-full rounded-lg border border-stone-200 px-2 py-1" value={editingForm.kind} onChange={(event) => setEditingForm({ ...editingForm, kind: event.target.value as ProviderKind })}>
                            <option value="anthropic">Anthropic</option>
                            <option value="openai-compatible">OpenAI-compatible</option>
                          </select>
                        ) : (
                          provider.kind
                        )}
                      </td>
                      <td className="p-3">
                        {isEditing ? (
                          <div className="grid min-w-64 gap-2">
                            <input className="rounded-lg border border-stone-200 px-2 py-1" value={editingForm.baseUrl} onChange={(event) => setEditingForm({ ...editingForm, baseUrl: event.target.value })} />
                            <input className="rounded-lg border border-stone-200 px-2 py-1" list={`provider-default-model-options-${provider.id}`} value={editingForm.defaultModel} onChange={(event) => setEditingForm({ ...editingForm, defaultModel: event.target.value })} />
                            <datalist id={`provider-default-model-options-${provider.id}`}>
                              {(cachedModelsForProvider(provider.id).length ? cachedModelsForProvider(provider.id) : cachedModelsForKind(editingForm.kind)).map((model) => <option key={model} value={model} />)}
                            </datalist>
                            <input className="rounded-lg border border-stone-200 px-2 py-1" type="password" value={editingForm.apiKey} onChange={(event) => setEditingForm({ ...editingForm, apiKey: event.target.value })} placeholder={provider.hasApiKey ? '留空则保留现有 API Key' : '输入 API Key'} />
                            <textarea className="min-h-16 rounded-lg border border-stone-200 px-2 py-1 font-mono text-xs" value={editingForm.modelPrefixes} onChange={(event) => setEditingForm({ ...editingForm, modelPrefixes: event.target.value })} placeholder="模型前缀路由" />
                          </div>
                        ) : (
                          <div className="grid gap-1">
                            <code>{provider.defaultModel}</code>
                            <span className="text-xs text-stone-500">前缀：{provider.modelPrefixes.length ? provider.modelPrefixes.join(', ') : '-'}</span>
                            <CapabilityBadges capabilities={capabilities} emptyLabel={provider.modelCache?.models.length ? '未推断能力标签' : undefined} />
                            <CapabilityEvidenceList capabilities={capabilities} />
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-col gap-1">
                          <div>{provider.isDefault ? <Badge tone="green">默认</Badge> : <Badge>备用</Badge>}</div>
                          {provider.isRuntime ? <Badge tone="blue">运行时 Provider</Badge> : null}
                          {isEditing ? (
                            <label className="inline-flex items-center gap-2 text-xs text-stone-600">
                              <input type="checkbox" checked={editingForm.enabled} onChange={(event) => setEditingForm({ ...editingForm, enabled: event.target.checked })} /> 启用
                            </label>
                          ) : (
                            <Badge tone={provider.enabled ? 'green' : 'amber'}>{provider.enabled ? '启用' : '停用'}</Badge>
                          )}
                          {provider.modelCache?.models.length ? <Badge tone={modelCacheTone(provider.modelCache.checkedAt)}>缓存模型 {provider.modelCache.models.length} · {formatCacheAge(provider.modelCache.checkedAt)}</Badge> : null}
                          {health ? (
                            <div className="text-xs text-stone-500">
                              <Badge tone={health.ok ? 'green' : 'amber'}>{health.ok ? '健康' : '异常'}</Badge>
                              <span className="ml-2">{health.path ?? (health.checkMode === 'models' ? '/v1/models' : '推理')} · {health.status ?? 'ERR'} / {health.latencyMs}ms</span>
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="flex flex-wrap gap-2 p-3">
                        {isEditing ? (
                          <>
                            <button className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2 py-1 text-emerald-700" disabled={isUpdating} onClick={() => void updateProvider(provider.id)}>
                              <Save size={14} /> {isUpdating ? '保存中' : '保存'}
                            </button>
                            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1" disabled={isUpdating} onClick={cancelEditingProvider}>
                              <X size={14} /> 取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1" disabled={!adminToken || provider.isRuntime} title={provider.isRuntime ? '运行时 Provider 来自环境变量，请修改 .env.local 后重启服务' : undefined} onClick={() => startEditingProvider(provider)}><Pencil size={14} /> 编辑</button>
                            <button className="rounded-lg border border-stone-200 px-2 py-1" disabled={!adminToken || provider.isRuntime} title={provider.isRuntime ? '运行时 Provider 的默认状态由环境变量注入决定' : undefined} onClick={() => void setDefaultProvider(provider.id)}>设默认</button>
                            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1" disabled={!adminToken || isChecking} onClick={() => void checkProvider(provider.id, 'inference')}>
                              <HeartPulse size={14} /> {isChecking ? '检查中' : '推理检查'}
                            </button>
                            <button className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1" disabled={!adminToken || isChecking} onClick={() => void checkProvider(provider.id, 'models')}>
                              <HeartPulse size={14} /> 刷新模型
                            </button>
                            <button className="rounded-lg border border-stone-200 px-2 py-1" disabled={!adminToken || !provider.modelCache?.models.length} onClick={() => void clearProviderModelCache(provider)}>清缓存</button>
                            <button className="rounded-lg border border-red-200 px-2 py-1 text-red-600" disabled={!adminToken || provider.isRuntime} title={provider.isRuntime ? '运行时 Provider 不会写入本地状态文件，不能在面板中删除' : undefined} onClick={() => void deleteProvider(provider)}><Trash2 size={14} /></button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {providers.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={5}>还没有 Provider</td></tr> : null}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      <section className="grid gap-6 lg:grid-cols-4">
        <Card title="路由与配额设置">
          <div className="grid gap-3 text-sm">
            <label className="grid gap-1 font-medium">
              路由策略
              <select className="rounded-xl border border-stone-200 px-3 py-2" value={settingsForm.routingStrategy} onChange={(event) => setSettingsForm({ ...settingsForm, routingStrategy: event.target.value as GatewaySettings['routingStrategy'] })}>
                <option value="priority">priority（默认优先）</option>
                <option value="round-robin">round-robin（候选轮询）</option>
              </select>
            </label>
            <label className="grid gap-1 font-medium">
              每日 Token 硬上限
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.dailyTokenLimit} onChange={(event) => setSettingsForm({ ...settingsForm, dailyTokenLimit: event.target.value })} placeholder="留空表示不限额" />
            </label>
            <label className="grid gap-1 font-medium">
              软告警比例（0-1）
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="decimal" value={settingsForm.dailySoftLimitRatio} onChange={(event) => setSettingsForm({ ...settingsForm, dailySoftLimitRatio: event.target.value })} />
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={settingsForm.retryOnRateLimit} onChange={(event) => setSettingsForm({ ...settingsForm, retryOnRateLimit: event.target.checked })} />
              429 参与 fallback
            </label>
            <p className="text-xs text-stone-500">默认关闭。开启后，上游返回 429 时会继续尝试同类备用 Provider；网络错误与 5xx 始终会 fallback。</p>
            <label className="grid gap-1 font-medium">
              月度成本软预算
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="decimal" value={settingsForm.monthlyCostBudget} onChange={(event) => setSettingsForm({ ...settingsForm, monthlyCostBudget: event.target.value })} placeholder="留空表示不设置" />
            </label>
            <label className="grid gap-1 font-medium">
              月度成本硬预算
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="decimal" value={settingsForm.monthlyCostHardBudget} onChange={(event) => setSettingsForm({ ...settingsForm, monthlyCostHardBudget: event.target.value })} placeholder="达到后拦截全部代理请求" />
            </label>
            <label className="grid gap-1 font-medium">
              日志保留条数（100-2000）
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.maxLogs} onChange={(event) => setSettingsForm({ ...settingsForm, maxLogs: event.target.value })} />
            </label>
            <label className="grid gap-1 font-medium">
              模型缓存自动刷新（小时，0=关闭）
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="decimal" value={settingsForm.modelCacheRefreshHours} onChange={(event) => setSettingsForm({ ...settingsForm, modelCacheRefreshHours: event.target.value })} />
            </label>
            <label className="grid gap-1 font-medium">
              客户端每日 Token 上限
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.clientDailyTokenLimit} onChange={(event) => setSettingsForm({ ...settingsForm, clientDailyTokenLimit: event.target.value })} placeholder="留空表示不按客户端限额" />
            </label>
            <p className="text-xs text-stone-500">请求可带 <code>x-gateway-client-id</code> / <code>x-gateway-tenant-id</code>；达到客户端日额度会返回 429。</p>
            <label className="grid gap-1 font-medium">
              Webhook 告警 URL
              <input className="rounded-xl border border-stone-200 px-3 py-2" value={settingsForm.alertWebhookUrl} onChange={(event) => setSettingsForm({ ...settingsForm, alertWebhookUrl: event.target.value })} placeholder="https://hooks.example.com/..." />
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={settingsForm.alertOnSoftBudget} onChange={(event) => setSettingsForm({ ...settingsForm, alertOnSoftBudget: event.target.checked })} />
              软预算告警
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={settingsForm.alertOnHardBudget} onChange={(event) => setSettingsForm({ ...settingsForm, alertOnHardBudget: event.target.checked })} />
              硬预算告警
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={settingsForm.alertOnHighErrorRate} onChange={(event) => setSettingsForm({ ...settingsForm, alertOnHighErrorRate: event.target.checked })} />
              高错误率告警
            </label>
            <label className="grid gap-1 font-medium">
              错误率阈值（0-1）
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="decimal" value={settingsForm.alertErrorRateThreshold} onChange={(event) => setSettingsForm({ ...settingsForm, alertErrorRateThreshold: event.target.value })} />
            </label>
            <label className="grid gap-1 font-medium">
              告警通道
              <select className="rounded-xl border border-stone-200 px-3 py-2" value={settingsForm.alertChannel} onChange={(event) => setSettingsForm({ ...settingsForm, alertChannel: event.target.value as any })}>
                <option value="webhook">通用 Webhook</option>
                <option value="dingtalk">钉钉机器人</option>
                <option value="email-webhook">邮件中继 Webhook</option>
                <option value="smtp">SMTP 直发（env）</option>
              </select>
            </label>
            <label className="grid gap-1 font-medium">
              钉钉加签 Secret（可选）
              <input className="rounded-xl border border-stone-200 px-3 py-2" type="password" value={settingsForm.alertDingTalkSecret} onChange={(event) => setSettingsForm({ ...settingsForm, alertDingTalkSecret: event.target.value })} placeholder="仅 dingtalk 通道需要" />
            </label>
            <label className="grid gap-1 font-medium">
              告警冷却（分钟）
              <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.alertCooldownMinutes} onChange={(event) => setSettingsForm({ ...settingsForm, alertCooldownMinutes: event.target.value })} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1 font-medium">
                静默开始小时
                <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.alertQuietHoursStart} onChange={(event) => setSettingsForm({ ...settingsForm, alertQuietHoursStart: event.target.value })} placeholder="0-23，可空" />
              </label>
              <label className="grid gap-1 font-medium">
                静默结束小时
                <input className="rounded-xl border border-stone-200 px-3 py-2" inputMode="numeric" value={settingsForm.alertQuietHoursEnd} onChange={(event) => setSettingsForm({ ...settingsForm, alertQuietHoursEnd: event.target.value })} placeholder="0-23，可空" />
              </label>
            </div>
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-3 font-medium text-white hover:bg-stone-800 disabled:opacity-60" disabled={savingSettings || !adminToken} onClick={() => void saveSettings()}>
              <Save size={18} /> {savingSettings ? '保存中...' : '保存设置'}
            </button>
            <p className="text-xs text-stone-500">当前策略：{settingsState.routingStrategy}；软告警阈值：{ratioPercent(settingsState.dailySoftLimitRatio)}；429 fallback：{settingsState.retryOnRateLimit ? '开启' : '关闭'}；日志上限：{settingsState.maxLogs ?? 300}；缓存自动刷新：{settingsState.modelCacheRefreshHours ? `${settingsState.modelCacheRefreshHours}h` : '关闭'}；客户端日额度：{settingsState.clientDailyTokenLimit ?? '不限额'}；Webhook：{settingsState.alertWebhookUrl ? '已配置' : '未配置'}</p>
          </div>
        </Card>

        <Card title="今日配额状态">
          <div className="grid gap-3 text-sm">
            <div className="flex items-center justify-between"><span className="text-stone-500">日期</span><span>{usage.quotaDate}</span></div>
            <div className="flex items-center justify-between"><span className="text-stone-500">今日 Tokens</span><span>{usage.dailyTokens}</span></div>
            <div className="flex items-center justify-between"><span className="text-stone-500">硬上限</span><span>{usage.dailyTokenLimit ?? '不限额'}</span></div>
            <div className="h-3 overflow-hidden rounded-full bg-stone-100">
              <div className={`h-full ${usage.quotaExceeded ? 'bg-red-500' : usage.softWarning ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${quotaPercent}%` }} />
            </div>
            <div className="flex gap-2">
              <Badge tone={usage.quotaExceeded ? 'amber' : 'green'}>{usage.quotaExceeded ? '已超额' : '未超额'}</Badge>
              <Badge tone={usage.softWarning ? 'amber' : 'green'}>{usage.softWarning ? '软告警' : '正常'}</Badge>
              <span className="text-stone-500">{ratioPercent(usage.dailyUsageRatio)}</span>
            </div>
            <div className="rounded-xl bg-stone-50 p-3 text-xs text-stone-600">
              <div className="flex items-center justify-between"><span>本月成本</span><span>{formatCurrency(usage.monthlyEstimatedCost, usage.currency)}</span></div>
              <div className="mt-1 flex items-center justify-between"><span>月软预算</span><span>{usage.monthlyCostBudget ? formatCurrency(usage.monthlyCostBudget, usage.currency) : '不限额'}</span></div>
              <div className="mt-1 flex items-center justify-between"><span>月硬预算</span><span>{usage.monthlyCostHardBudget ? formatCurrency(usage.monthlyCostHardBudget, usage.currency) : '不限额'}</span></div>
              <div className="mt-2 flex gap-2">
                <Badge tone={usage.monthlySoftWarning ? 'amber' : 'green'}>{usage.monthlySoftWarning ? '月预算告警' : '月预算正常'}</Badge>
                <Badge tone={usage.monthlyHardExceeded ? 'red' : 'green'}>{usage.monthlyHardExceeded ? '硬预算已触发' : '硬预算未触发'}</Badge>
                <span>{ratioPercent(usage.monthlyCostRatio)}</span>
              </div>
            </div>
          </div>
        </Card>

        <Card title="路由说明">
          <div className="space-y-2 text-sm text-stone-600">
            <p>请求可通过 <code>x-gateway-provider-id</code> 指定 Provider，通过 <code>x-gateway-client-id</code> 标识客户端并参与客户端日额度。</p>
            <p>未指定时先匹配模型别名绑定的 Provider，再按默认模型精确匹配、最长 modelPrefixes 前缀匹配，最后回退到默认 Provider。</p>
            <p>`/v1/embeddings`、`/v1/audio/*` 与 `/v1/images/*` 会额外按 `/models` 缓存弱推断能力做候选预筛选；无明确证据时会保留无缓存 Provider，并在模拟器中提示风险。</p>
            <p><code>round-robin</code> 只在同一候选集合内轮换首选项。</p>
          </div>
        </Card>

        <Card title="路由模拟器">
          <div className="grid gap-3 text-sm">
            <select className="rounded-xl border border-stone-200 px-3 py-2" value={routeEndpoint} onChange={(event) => setRouteEndpoint(event.target.value)}>
              <option value="/v1/messages">/v1/messages</option>
              <option value="/v1/chat/completions">/v1/chat/completions</option>
              <option value="/v1/responses">/v1/responses</option>
              <option value="/v1/embeddings">/v1/embeddings</option>
              <option value="/v1/images/generations">/v1/images/generations</option>
              <option value="/v1/models">/v1/models</option>
              <option value="/v1/files">/v1/files</option>
              <option value="/v1/batches">/v1/batches</option>
            </select>
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={routeModel} onChange={(event) => setRouteModel(event.target.value)} placeholder="请求模型，可留空" />
            <select className="rounded-xl border border-stone-200 px-3 py-2" value={routeProviderId} onChange={(event) => setRouteProviderId(event.target.value)}>
              <option value="">不指定 Provider</option>
              {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
            </select>
            <select className="rounded-xl border border-stone-200 px-3 py-2" value={routeCapabilityFilter} onChange={(event) => setRouteCapabilityFilter(event.target.value as RouteCapabilityFilter)}>
              <option value="auto">能力筛选：自动{inferredRouteCapability ? `（${capabilityLabel(inferredRouteCapability)}）` : ''}</option>
              <option value="none">能力筛选：关闭</option>
              <option value="vision">能力筛选：vision</option>
              <option value="tools">能力筛选：tools</option>
              <option value="embeddings">能力筛选：embeddings</option>
              <option value="audio">能力筛选：audio</option>
              <option value="images">能力筛选：images</option>
            </select>
            <div className="text-xs text-stone-500">
              当前{activeRouteCapability ? `要求 ${capabilityLabel(activeRouteCapability)} 能力；` : '不要求能力筛选；'}真实代理会对 embeddings/audio/images endpoint 自动应用能力预筛选。
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-stone-600">
              <input type="checkbox" checked={routeHasAnthropicVersion} onChange={(event) => setRouteHasAnthropicVersion(event.target.checked)} /> 带 anthropic-version 头
            </label>
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-2 font-medium text-white disabled:opacity-60" disabled={!adminToken || simulatingRoute} onClick={() => void simulateRoute()}>
              <RefreshCw size={16} /> {simulatingRoute ? '模拟中...' : '模拟路由'}
            </button>
            {routeSimulation ? (
              <div className="grid gap-2 rounded-2xl bg-stone-50 p-3 text-xs text-stone-600">
                <div><strong>路径：</strong>{routeSimulation.route.upstreamPath} · {routeSimulation.route.providerKind ?? 'any'}</div>
                <div><strong>依据：</strong>{routeSimulation.selection.basisDetail}</div>
                <div><strong>Provider：</strong>{routeSimulation.selection.hitProvider?.name ?? '未命中'}</div>
                <div className="flex flex-wrap items-center gap-2"><strong>能力：</strong><CapabilityBadges capabilities={simulatedProviderCapabilities} emptyLabel={routeSimulation.selection.hitProvider ? '未推断能力标签' : '无 Provider'} /></div>
                {routeSimulation.capability ? (
                  <div className="grid gap-1 rounded-xl border border-stone-200 bg-white p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>能力筛选：</strong>
                      <Badge tone={capabilityMatchTone(routeSimulation.capability.status)}>{capabilityMatchLabel(routeSimulation.capability.status)}</Badge>
                      {routeSimulation.capability.requestedCapability ? <span>{capabilityLabel(routeSimulation.capability.requestedCapability)}</span> : <span>未要求</span>}
                    </div>
                    <div>{routeSimulation.capability.detail}</div>
                  </div>
                ) : null}
                <div><strong>模型：</strong>{routeSimulation.alias.requestedModel ?? '-'} → {routeSimulation.selection.upstreamModel ?? '-'}</div>
                {routeSimulation.warnings.length ? <div className="text-amber-700">{routeSimulation.warnings.join('；')}</div> : null}
                <details>
                  <summary className="cursor-pointer font-medium">候选列表</summary>
                  <div className="mt-2 grid gap-2">
                    {routeSimulation.candidates.map((candidate) => (
                      <div className="rounded-xl border border-stone-200 bg-white p-2" key={candidate.provider.id}>
                        <div>#{candidate.rank} {candidate.provider.name} · {candidate.match}{candidate.selected ? ' · 命中' : ''}</div>
                        <div className="text-stone-500">{candidate.reason}{candidate.capabilityFilterReason ? `；${candidate.capabilityFilterReason}` : ''}</div>
                        <CapabilityMatchSummary match={candidate.capabilityMatch} />
                      </div>
                    ))}
                    {routeSimulation.candidates.length === 0 ? <div>无候选 Provider</div> : null}
                  </div>
                </details>
                {routeSimulation.capability?.candidates.length ? (
                  <details>
                    <summary className="cursor-pointer font-medium">能力筛选明细</summary>
                    <div className="mt-2 grid gap-2">
                      {routeSimulation.capability.candidates.map((candidate) => (
                        <div className="rounded-xl border border-stone-200 bg-white p-2" key={candidate.provider.id}>
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{candidate.provider.name}</span>
                            <Badge tone={candidate.eligible ? 'green' : 'amber'}>{candidate.eligible ? '保留' : '过滤'}</Badge>
                          </div>
                          <div className="text-stone-500">{candidate.filterReason}</div>
                          <CapabilityMatchSummary match={candidate.match} />
                        </div>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}
          </div>
        </Card>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <Card title="模型别名">
          <p className="mb-3 text-xs text-stone-500">目标模型建议来自 Provider 的 /models 缓存；缓存可能过期但仍会作为建议，仍可手动输入未缓存模型。</p>
          <form className="mb-4 grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto]" onSubmit={createAlias}>
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={aliasForm.name} onChange={(event) => setAliasForm({ ...aliasForm, name: event.target.value })} placeholder="请求模型，如 opus" />
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" list="alias-target-model-options" value={aliasForm.targetModel} onChange={(event) => setAliasForm({ ...aliasForm, targetModel: event.target.value })} placeholder="上游模型" />
            <datalist id="alias-target-model-options">
              {aliasTargetModelOptions(aliasForm.providerId).map((model) => <option key={model} value={model} />)}
            </datalist>
            <select className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={aliasForm.providerId} onChange={(event) => setAliasForm({ ...aliasForm, providerId: event.target.value })}>
              <option value="">不绑定 Provider</option>
              {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
            </select>
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-60" disabled={savingAlias || !adminToken}><Plus size={16} /> 添加</button>
          </form>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">别名</th><th className="p-3">目标模型</th><th className="p-3">Provider</th><th className="p-3">操作</th></tr></thead>
              <tbody>
                {aliases.map((alias) => {
                  const isEditing = editingAliasId === alias.id && editingAliasForm;
                  const diagnostic = aliasDiagnostics.find((item) => item.aliasId === alias.id);
                  return (
                    <tr className="border-t border-stone-100" key={alias.id}>
                      <td className="p-3">
                        {isEditing ? <input className="w-full rounded-lg border border-stone-200 px-2 py-1" value={editingAliasForm.name} onChange={(event) => setEditingAliasForm({ ...editingAliasForm, name: event.target.value })} /> : <code>{alias.name}</code>}
                      </td>
                      <td className="p-3">
                        {isEditing ? (
                          <>
                            <input className="w-full rounded-lg border border-stone-200 px-2 py-1" list={`alias-target-model-options-${alias.id}`} value={editingAliasForm.targetModel} onChange={(event) => setEditingAliasForm({ ...editingAliasForm, targetModel: event.target.value })} />
                            <datalist id={`alias-target-model-options-${alias.id}`}>
                              {aliasTargetModelOptions(editingAliasForm.providerId).map((model) => <option key={model} value={model} />)}
                            </datalist>
                          </>
                        ) : <code>{alias.targetModel}</code>}
                      </td>
                      <td className="p-3">
                        {isEditing ? (
                          <select className="w-full rounded-lg border border-stone-200 px-2 py-1" value={editingAliasForm.providerId} onChange={(event) => setEditingAliasForm({ ...editingAliasForm, providerId: event.target.value })}>
                            <option value="">不绑定 Provider</option>
                            {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                          </select>
                        ) : (
                          <div className="grid gap-1">
                            <span>{providers.find((provider) => provider.id === alias.providerId)?.name ?? '-'}</span>
                            {diagnostic ? <Badge tone={diagnostic.tone}>{diagnostic.message}</Badge> : null}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex gap-2">
                          {isEditing ? (
                            <>
                              <button className="rounded-lg border border-emerald-200 px-2 py-1 text-emerald-700 disabled:opacity-60" onClick={() => void updateAlias(alias.id)} disabled={savingAlias}><Save size={14} /></button>
                              <button className="rounded-lg border border-stone-200 px-2 py-1" onClick={cancelEditingAlias} disabled={savingAlias}><X size={14} /></button>
                            </>
                          ) : (
                            <>
                              <button className="rounded-lg border border-stone-200 px-2 py-1" onClick={() => startEditingAlias(alias)}><Pencil size={14} /></button>
                              <button className="rounded-lg border border-red-200 px-2 py-1 text-red-600" onClick={() => void deleteAlias(alias)}><Trash2 size={14} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {aliases.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={4}>暂无模型别名</td></tr> : null}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="模型成本配置">
          <p className="mb-3 text-xs text-stone-500">模型名建议来自所有 Provider 的 /models 缓存；缓存可能过期但仍会作为建议，成本估算仍按精确模型名匹配。</p>
          <form className="mb-4 grid gap-3 md:grid-cols-[1fr_120px_120px_90px_auto]" onSubmit={createCost}>
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" list="cost-model-options" value={costForm.model} onChange={(event) => setCostForm({ ...costForm, model: event.target.value })} placeholder="模型名" />
            <datalist id="cost-model-options">
              {allCachedModels.map((model) => <option key={model} value={model} />)}
            </datalist>
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" inputMode="decimal" value={costForm.inputPerMillion} onChange={(event) => setCostForm({ ...costForm, inputPerMillion: event.target.value })} placeholder="Input / M" />
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" inputMode="decimal" value={costForm.outputPerMillion} onChange={(event) => setCostForm({ ...costForm, outputPerMillion: event.target.value })} placeholder="Output / M" />
            <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={costForm.currency} onChange={(event) => setCostForm({ ...costForm, currency: event.target.value })} />
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-2 text-sm font-medium text-white disabled:opacity-60" disabled={savingCost || !adminToken}><Plus size={16} /> 添加</button>
          </form>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">模型</th><th className="p-3">Input/M</th><th className="p-3">Output/M</th><th className="p-3">币种</th><th className="p-3">操作</th></tr></thead>
              <tbody>
                {costs.map((cost) => {
                  const isEditing = editingCostId === cost.id && editingCostForm;
                  return (
                    <tr className="border-t border-stone-100" key={cost.id}>
                      <td className="p-3">
                        {isEditing ? <input className="w-full rounded-lg border border-stone-200 px-2 py-1" list="cost-model-options" value={editingCostForm.model} onChange={(event) => setEditingCostForm({ ...editingCostForm, model: event.target.value })} /> : <code>{cost.model}</code>}
                      </td>
                      <td className="p-3">
                        {isEditing ? <input className="w-full rounded-lg border border-stone-200 px-2 py-1" inputMode="decimal" value={editingCostForm.inputPerMillion} onChange={(event) => setEditingCostForm({ ...editingCostForm, inputPerMillion: event.target.value })} /> : cost.inputPerMillion}
                      </td>
                      <td className="p-3">
                        {isEditing ? <input className="w-full rounded-lg border border-stone-200 px-2 py-1" inputMode="decimal" value={editingCostForm.outputPerMillion} onChange={(event) => setEditingCostForm({ ...editingCostForm, outputPerMillion: event.target.value })} /> : cost.outputPerMillion}
                      </td>
                      <td className="p-3">
                        {isEditing ? <input className="w-full rounded-lg border border-stone-200 px-2 py-1" value={editingCostForm.currency} onChange={(event) => setEditingCostForm({ ...editingCostForm, currency: event.target.value })} /> : cost.currency}
                      </td>
                      <td className="p-3">
                        <div className="flex gap-2">
                          {isEditing ? (
                            <>
                              <button className="rounded-lg border border-emerald-200 px-2 py-1 text-emerald-700 disabled:opacity-60" onClick={() => void updateCost(cost.id)} disabled={savingCost}><Save size={14} /></button>
                              <button className="rounded-lg border border-stone-200 px-2 py-1" onClick={cancelEditingCost} disabled={savingCost}><X size={14} /></button>
                            </>
                          ) : (
                            <>
                              <button className="rounded-lg border border-stone-200 px-2 py-1" onClick={() => startEditingCost(cost)}><Pencil size={14} /></button>
                              <button className="rounded-lg border border-red-200 px-2 py-1 text-red-600" onClick={() => void deleteCost(cost)}><Trash2 size={14} /></button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {costs.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={5}>暂无模型成本配置</td></tr> : null}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      <Card title="Token 用量聚合">
        <div className="grid gap-4 md:grid-cols-5">
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">请求数</p><p className="mt-2 text-2xl font-bold">{usage?.requestCount ?? 0}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">Input Tokens</p><p className="mt-2 text-2xl font-bold">{usage?.inputTokens ?? 0}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">Output Tokens</p><p className="mt-2 text-2xl font-bold">{usage?.outputTokens ?? 0}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">Total Tokens</p><p className="mt-2 text-2xl font-bold">{usage?.totalTokens ?? 0}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">Estimated Cost</p><p className="mt-2 text-2xl font-bold">{formatCurrency(usage?.estimatedCost, usage?.currency)}</p></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-stone-200 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <strong className="text-sm">最近延迟趋势</strong>
              <span className="text-xs text-stone-500">基于当前筛选日志最近 {latencyTrend.length} 点</span>
            </div>
            <div className="h-56">
              {latencyTrend.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={latencyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                    <XAxis dataKey="time" hide />
                    <YAxis width={48} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value) => [`${value} ms`, '耗时']} labelFormatter={(label, payload) => `${label}${payload?.[0]?.payload?.provider ? ` · ${payload[0].payload.provider}` : ''}`} />
                    <Line type="monotone" dataKey="durationMs" stroke="#0f766e" strokeWidth={2} dot={false} name="耗时" />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-stone-500">暂无日志可绘制延迟趋势</div>
              )}
            </div>
          </div>
          <div className="rounded-2xl border border-stone-200 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <strong className="text-sm">Provider 平均延迟</strong>
              <span className="text-xs text-stone-500">当前筛选日志聚合</span>
            </div>
            <div className="h-56">
              {latencyByProvider.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={latencyByProvider}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                    <XAxis dataKey="provider" tick={{ fontSize: 11 }} interval={0} height={48} />
                    <YAxis width={48} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value, _name, item) => [`${value} ms`, `平均耗时 · ${item.payload.count} 次`]} />
                    <Bar dataKey="avgMs" fill="#d97706" radius={[6, 6, 0, 0]} name="平均耗时" />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-stone-500">暂无 Provider 延迟数据</div>
              )}
            </div>
          </div>
        </div>
        <div className="mt-4 rounded-2xl border border-stone-200 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong className="text-sm">Endpoint 延迟看板</strong>
              <p className="text-xs text-stone-500">按路径聚合平均/最大延迟与错误率，来自 `/api/metrics/latency`。</p>
            </div>
            <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm disabled:opacity-60" disabled={!adminToken || endpointLatencyBusy} onClick={() => void loadEndpointLatency()}>
              <RefreshCw size={16} /> {endpointLatencyBusy ? '加载中...' : '刷新看板'}
            </button>
          </div>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500">
                <tr>
                  <th className="p-3">Endpoint</th>
                  <th className="p-3">请求数</th>
                  <th className="p-3">平均延迟</th>
                  <th className="p-3">最大延迟</th>
                  <th className="p-3">错误数</th>
                  <th className="p-3">错误率</th>
                </tr>
              </thead>
              <tbody>
                {endpointLatency.map((item) => (
                  <tr className="border-t border-stone-100" key={item.path}>
                    <td className="p-3"><code>{item.path}</code></td>
                    <td className="p-3">{item.requestCount}</td>
                    <td className="p-3">{item.averageLatencyMs}ms</td>
                    <td className="p-3">{item.maxLatencyMs}ms</td>
                    <td className="p-3">{item.errorCount}</td>
                    <td className="p-3">{Math.round(item.errorRate * 10000) / 100}%</td>
                  </tr>
                ))}
                {endpointLatency.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={6}>点击“刷新看板”加载 endpoint 延迟</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">Provider</th><th className="p-3">请求数</th><th className="p-3">Input</th><th className="p-3">Output</th><th className="p-3">Total</th><th className="p-3">Cost</th></tr></thead>
              <tbody>
                {(usage?.byProvider ?? []).map((item) => <tr className="border-t border-stone-100" key={item.providerId ?? item.providerName}><td className="p-3">{item.providerName}</td><td className="p-3">{item.requestCount}</td><td className="p-3">{item.inputTokens}</td><td className="p-3">{item.outputTokens}</td><td className="p-3">{item.totalTokens}</td><td className="p-3">{formatCurrency(item.estimatedCost, item.currency)}</td></tr>)}
                {(usage?.byProvider.length ?? 0) === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={6}>暂无 Provider 用量</td></tr> : null}
              </tbody>
            </table>
          </div>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">Model</th><th className="p-3">请求数</th><th className="p-3">Input</th><th className="p-3">Output</th><th className="p-3">Total</th><th className="p-3">Cost</th></tr></thead>
              <tbody>
                {(usage?.byModel ?? []).map((item) => <tr className="border-t border-stone-100" key={item.model}><td className="p-3"><code>{item.model}</code></td><td className="p-3">{item.requestCount}</td><td className="p-3">{item.inputTokens}</td><td className="p-3">{item.outputTokens}</td><td className="p-3">{item.totalTokens}</td><td className="p-3">{formatCurrency(item.estimatedCost, item.currency)}</td></tr>)}
                {(usage?.byModel.length ?? 0) === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={6}>暂无 Model 用量</td></tr> : null}
              </tbody>
            </table>
          </div>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">Client</th><th className="p-3">请求数</th><th className="p-3">Total</th><th className="p-3">Cost</th></tr></thead>
              <tbody>
                {(usage?.byClient ?? []).map((item) => <tr className="border-t border-stone-100" key={item.clientId}><td className="p-3"><code>{item.clientId}</code></td><td className="p-3">{item.requestCount}</td><td className="p-3">{item.totalTokens}</td><td className="p-3">{formatCurrency(item.estimatedCost, item.currency)}</td></tr>)}
                {(usage?.byClient?.length ?? 0) === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={4}>暂无 Client 用量</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <Card title="配置导入 / 加密备份">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
            <label className="grid gap-2 text-sm font-medium">
              Provider JSON
              <textarea
                className="min-h-36 rounded-xl border border-stone-200 px-3 py-2 font-mono text-xs"
                placeholder={'{\n  "providers": [\n    {\n      "name": "Anthropic",\n      "kind": "anthropic",\n      "baseUrl": "https://api.anthropic.com",\n      "apiKey": "sk-ant-...",\n      "defaultModel": "claude-opus-4-8"\n    }\n  ]\n}'}
                value={importText}
                onChange={(event) => setImportText(event.target.value)}
              />
            </label>
            <div className="flex flex-col justify-between gap-3 rounded-2xl bg-stone-50 p-4 text-sm text-stone-600">
              <div className="grid gap-3">
                <p>明文导入要求提供 <code>apiKey</code>；“导出脱敏配置”只备份非敏感字段。</p>
                {importPreview ? (
                  <div className="grid gap-2 rounded-xl border border-stone-200 bg-white p-3 text-xs">
                    <div className="flex flex-wrap gap-2">
                      <Badge tone="blue">Providers {importPreview.providers}</Badge>
                      <Badge tone="blue">Aliases {importPreview.aliases}</Badge>
                      <Badge tone="blue">Costs {importPreview.costs}</Badge>
                    </div>
                    <Badge tone={importPreview.hasPlainKeys ? 'green' : 'amber'}>
                      {importPreview.hasPlainKeys ? '包含明文 API Key' : '未发现明文 API Key，脱敏导出不能恢复 Provider 密钥'}
                    </Badge>
                  </div>
                ) : importText.trim() ? (
                  <Badge tone="red">JSON 无法解析，请检查格式</Badge>
                ) : null}
              </div>
              <button
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-3 font-medium text-white hover:bg-stone-800 disabled:opacity-60"
                disabled={importing || !importText.trim() || !adminToken}
                onClick={() => void importConfig()}
              >
                <Upload size={18} /> {importing ? '导入中...' : '导入配置'}
              </button>
            </div>
          </div>
          <div className="grid gap-3 rounded-2xl border border-stone-200 p-4 text-sm">
            <strong>加密备份（可恢复密钥）</strong>
            <p className="text-xs text-stone-500">使用 passphrase 导出/导入包含明文上游 Key 的加密包。请只在本机可信环境操作。</p>
            <label className="grid gap-1 font-medium">
              Passphrase（至少 8 位）
              <input className="rounded-xl border border-stone-200 px-3 py-2" type="password" value={backupPassphrase} onChange={(event) => setBackupPassphrase(event.target.value)} placeholder="用于加密/解密备份" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 disabled:opacity-60" disabled={!adminToken || backupBusy} onClick={() => void exportEncryptedBackup()}>
                <Download size={16} /> {backupBusy ? '处理中...' : '导出加密备份'}
              </button>
            </div>
            <label className="grid gap-1 font-medium">
              加密备份 JSON
              <textarea className="min-h-28 rounded-xl border border-stone-200 px-3 py-2 font-mono text-xs" value={backupImportText} onChange={(event) => setBackupImportText(event.target.value)} placeholder='粘贴 {"backup":{...}} 或直接粘贴 backup 对象' />
            </label>
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 font-medium text-white hover:bg-amber-500 disabled:opacity-60" disabled={!adminToken || backupBusy || !backupImportText.trim()} onClick={() => void importEncryptedBackup()}>
              <Upload size={16} /> {backupBusy ? '导入中...' : '导入加密备份'}
            </button>
          </div>
        </div>
      </Card>

      <Card title="客户端独立 Token">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <div className="grid gap-3 text-sm">
            <p className="text-xs text-stone-500">创建后可用独立 proxy token 访问 `/v1/*`；可选绑定 `x-gateway-client-id` 与客户端日额度。全局 proxy token 仍可用。</p>
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={clientForm.name} onChange={(event) => setClientForm({ ...clientForm, name: event.target.value })} placeholder="客户端名称" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={clientForm.clientId} onChange={(event) => setClientForm({ ...clientForm, clientId: event.target.value })} placeholder="clientId（可空，自动生成）" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={clientForm.tenantId} onChange={(event) => setClientForm({ ...clientForm, tenantId: event.target.value })} placeholder="tenantId（可空，轻量多租户）" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={clientForm.dailyTokenLimit} onChange={(event) => setClientForm({ ...clientForm, dailyTokenLimit: event.target.value })} placeholder="客户端日额度（可空）" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={clientForm.token} onChange={(event) => setClientForm({ ...clientForm, token: event.target.value })} placeholder="自定义 token（可空，至少 8 位）" />
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-3 font-medium text-white disabled:opacity-60" disabled={!adminToken} onClick={() => void createClientCredential()}>
              <Plus size={16} /> 创建客户端 Token
            </button>
            {createdClientToken ? <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">明文 token（仅此一次）：<code>{createdClientToken}</code></div> : null}
          </div>
          <div className="overflow-hidden rounded-2xl border border-stone-200">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">名称</th><th className="p-3">ClientId</th><th className="p-3">Tenant</th><th className="p-3">Token</th><th className="p-3">日额度</th><th className="p-3">操作</th></tr></thead>
              <tbody>
                {clients.map((client) => (
                  <tr className="border-t border-stone-100" key={client.id}>
                    <td className="p-3">{client.name}</td>
                    <td className="p-3"><code>{client.clientId}</code></td>
                    <td className="p-3"><code>{client.tenantId ?? '-'}</code></td>
                    <td className="p-3"><code>{client.tokenPreview}</code></td>
                    <td className="p-3">{client.dailyTokenLimit ?? '默认'}</td>
                    <td className="p-3"><button className="rounded-lg border border-red-200 px-2 py-1 text-red-600" onClick={() => void deleteClientCredential(client.id, client.name)}><Trash2 size={14} /></button></td>
                  </tr>
                ))}
                {clients.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={6}>暂无客户端 Token</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      
      <Card title="多租户运营">
        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <div className="grid gap-3 text-sm">
            <p className="text-xs text-stone-500">创建租户后，可把 Provider/Client 绑定到 tenantId；请求带 x-gateway-tenant-id 时会优先匹配同租户 Provider，并应用租户日额度。</p>
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={tenantForm.name} onChange={(event) => setTenantForm({ ...tenantForm, name: event.target.value })} placeholder="租户名称" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={tenantForm.dailyTokenLimit} onChange={(event) => setTenantForm({ ...tenantForm, dailyTokenLimit: event.target.value })} placeholder="租户日额度（可空）" />
            <input className="rounded-xl border border-stone-200 px-3 py-2" value={tenantForm.notes} onChange={(event) => setTenantForm({ ...tenantForm, notes: event.target.value })} placeholder="备注" />
            <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-stone-950 px-4 py-3 font-medium text-white disabled:opacity-60" disabled={!adminToken} onClick={() => void (async () => {
              if (!tenantForm.name.trim()) { setNotice({ type: 'error', message: '请输入租户名称' }); return; }
              await requestJson('/api/tenants', authOptions({ method: 'POST', body: JSON.stringify({ name: tenantForm.name.trim(), dailyTokenLimit: tenantForm.dailyTokenLimit.trim() ? Number(tenantForm.dailyTokenLimit) : null, notes: tenantForm.notes.trim() || null }) }));
              setTenantForm({ name: '', dailyTokenLimit: '', notes: '' });
              setNotice({ type: 'success', message: '租户已创建' });
              const next = await requestJson<Array<{ id: string; name: string; dailyTokenLimit: number | null; enabled: boolean; notes: string | null }>>('/api/tenants', authOptions());
              setTenants(next);
              const audit = await requestJson<Array<{ id: string; tenantId: string | null; actor: string; action: string; detail: string | null; createdAt: string }>>('/api/audit?limit=50', authOptions());
              setAuditEvents(audit);
            })()}>创建租户</button>
            <button className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-4 py-2 text-sm" disabled={!adminToken} onClick={() => void (async () => {
              const [nextTenants, audit] = await Promise.all([
                requestJson<Array<{ id: string; name: string; dailyTokenLimit: number | null; enabled: boolean; notes: string | null }>>('/api/tenants', authOptions()),
                requestJson<Array<{ id: string; tenantId: string | null; actor: string; action: string; detail: string | null; createdAt: string }>>('/api/audit?limit=50', authOptions()),
              ]);
              setTenants(nextTenants);
              setAuditEvents(audit);
            })()}>刷新租户/审计</button>
          </div>
          <div className="grid gap-3">
            <div className="overflow-hidden rounded-2xl border border-stone-200">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">名称</th><th className="p-3">ID</th><th className="p-3">日额度</th><th className="p-3">状态</th><th className="p-3">操作</th></tr></thead>
                <tbody>
                  {tenants.map((tenant) => (
                    <tr className="border-t border-stone-100" key={tenant.id}>
                      <td className="p-3">{tenant.name}</td>
                      <td className="p-3"><code>{tenant.id}</code></td>
                      <td className="p-3">{tenant.dailyTokenLimit ?? '不限额'}</td>
                      <td className="p-3">{tenant.enabled ? '启用' : '停用'}</td>
                      <td className="p-3"><button className="rounded-lg border border-red-200 px-2 py-1 text-red-600" onClick={() => void (async () => {
                        if (!window.confirm(`删除租户 ${tenant.name}？`)) return;
                        await requestJson(`/api/tenants/${tenant.id}`, authOptions({ method: 'DELETE' }));
                        setTenants((current) => current.filter((item) => item.id !== tenant.id));
                      })()}>删除</button></td>
                    </tr>
                  ))}
                  {tenants.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={5}>暂无租户</td></tr> : null}
                </tbody>
              </table>
            </div>
            <div className="overflow-hidden rounded-2xl border border-stone-200">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-stone-50 text-left text-stone-500"><tr><th className="p-3">时间</th><th className="p-3">动作</th><th className="p-3">租户</th><th className="p-3">详情</th></tr></thead>
                <tbody>
                  {auditEvents.map((event) => (
                    <tr className="border-t border-stone-100" key={event.id}>
                      <td className="p-3 text-stone-500">{new Date(event.createdAt).toLocaleString()}</td>
                      <td className="p-3"><code>{event.action}</code></td>
                      <td className="p-3"><code>{event.tenantId ?? '-'}</code></td>
                      <td className="p-3">{event.detail ?? '-'}</td>
                    </tr>
                  ))}
                  {auditEvents.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={4}>暂无审计事件</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Card>
      <Card title="历史日志查询（Drizzle）">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-stone-600">查询 Drizzle 主库历史日志，可超过 JSON 短期窗口。沿用上方日志筛选条件。</p>
          <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-3 py-2 disabled:opacity-60" disabled={!adminToken || archiveBusy} onClick={() => void queryArchiveLogs()}>
            <RefreshCw size={16} /> {archiveBusy ? '查询中...' : '查询历史日志'}
          </button>
        </div>
        <div className="overflow-auto rounded-2xl border border-stone-200">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-stone-50 text-left text-stone-500">
              <tr>
                <th className="p-3">时间</th><th className="p-3">Client</th><th className="p-3">Provider</th><th className="p-3">路径</th><th className="p-3">模型</th><th className="p-3">状态</th><th className="p-3">Tokens</th><th className="p-3">耗时</th>
              </tr>
            </thead>
            <tbody>
              {archiveLogs.map((log) => (
                <tr className="border-t border-stone-100" key={`archive-${log.id}`}>
                  <td className="p-3 text-stone-500">{new Date(log.createdAt).toLocaleString()}</td>
                  <td className="p-3"><code>{log.clientId ?? '-'}</code></td>
                  <td className="p-3">{log.providerName ?? '-'}</td>
                  <td className="p-3"><code>{log.path}</code></td>
                  <td className="p-3"><code>{log.upstreamModel ?? log.model ?? '-'}</code></td>
                  <td className="p-3"><Badge tone={statusTone(log.status)}>{log.status}</Badge></td>
                  <td className="p-3">{log.totalTokens ?? 0}</td>
                  <td className="p-3">{log.durationMs}ms</td>
                </tr>
              ))}
              {archiveLogs.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={8}>尚未查询或无历史日志</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="最近请求日志">
        <div className="mb-4 grid gap-3 md:grid-cols-5">
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">筛选结果</p><p className="mt-2 text-2xl font-bold">{logSummary.total}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">错误请求</p><p className="mt-2 text-2xl font-bold">{logSummary.errored}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">4xx / 429</p><p className="mt-2 text-2xl font-bold">{logSummary.clientErrors} / {logSummary.rateLimited}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">5xx</p><p className="mt-2 text-2xl font-bold">{logSummary.serverErrors}</p></div>
          <div className="rounded-2xl bg-stone-50 p-4"><p className="text-sm text-stone-500">平均耗时</p><p className="mt-2 text-2xl font-bold">{logSummary.averageLatencyMs}ms</p></div>
        </div>
        <div className="mb-4 grid gap-3 md:grid-cols-[120px_120px_1fr_1fr_1fr_auto]">
          <select className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logLimit} onChange={(event) => setLogLimit(Number(event.target.value))}>
            <option value={50}>50 条</option>
            <option value={100}>100 条</option>
            <option value={200}>200 条</option>
            <option value={300}>300 条</option>
          </select>
          <select className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logStatusFilter} onChange={(event) => setLogStatusFilter(event.target.value as LogStatusFilter)}>
            <option value="all">全部状态</option>
            <option value="2xx">2xx</option>
            <option value="4xx">4xx</option>
            <option value="5xx">5xx</option>
            <option value="error">错误</option>
          </select>
          <select className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logProviderFilter} onChange={(event) => setLogProviderFilter(event.target.value)}>
            <option value="">全部 Provider</option>
            {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select>
          <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logModelQuery} onChange={(event) => setLogModelQuery(event.target.value)} placeholder="筛选模型" />
          <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logPathQuery} onChange={(event) => setLogPathQuery(event.target.value)} placeholder="筛选路径" />
          <button className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm" onClick={exportLogs} disabled={filteredLogs.length === 0}>
            <Download size={16} /> 导出日志
          </button>
        </div>
        <div className="mb-4 grid gap-3 md:grid-cols-[160px_1fr_1fr_auto]">
          <select className="rounded-xl border border-stone-200 px-3 py-2 text-sm" value={logTimeRange} onChange={(event) => setLogTimeRange(event.target.value as LogTimeRange)}>
            <option value="all">全部时间</option>
            <option value="1h">最近 1 小时</option>
            <option value="24h">最近 24 小时</option>
            <option value="7d">最近 7 天</option>
            <option value="custom">自定义时间</option>
          </select>
          <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm disabled:bg-stone-50" type="datetime-local" value={logFrom} onChange={(event) => setLogFrom(event.target.value)} disabled={logTimeRange !== 'custom'} />
          <input className="rounded-xl border border-stone-200 px-3 py-2 text-sm disabled:bg-stone-50" type="datetime-local" value={logTo} onChange={(event) => setLogTo(event.target.value)} disabled={logTimeRange !== 'custom'} />
          <button className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-200 px-3 py-2 text-sm" onClick={() => void refresh(true)} disabled={!adminToken || refreshing}>
            <RefreshCw size={16} /> 应用查询
          </button>
        </div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
          <span>显示 {filteredLogs.length} / {logs.length} 条已加载日志；服务端查询基于当前 JSON 保留窗口（最多最近 {settingsState.maxLogs ?? 300} 条）。</span>
          {hasMoreLogs ? <Badge tone="blue">还有更多</Badge> : <Badge tone="neutral">已到末尾</Badge>}
        </div>
        <div className="overflow-auto rounded-2xl border border-stone-200">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-stone-50 text-left text-stone-500">
              <tr>
                <th className="p-3">时间</th><th className="p-3">方法</th><th className="p-3">Provider</th><th className="p-3">路径</th><th className="p-3">请求模型</th><th className="p-3">上游模型</th><th className="p-3">状态</th><th className="p-3">Tokens</th><th className="p-3">Cost</th><th className="p-3">耗时</th><th className="p-3">错误</th>
              </tr>
            </thead>
            <tbody>
              {filteredLogs.map((log) => (
                <tr className="border-t border-stone-100" key={log.id}>
                  <td className="p-3 text-stone-500">{new Date(log.createdAt).toLocaleString()}</td>
                  <td className="p-3">{log.method}</td>
                  <td className="p-3">{log.providerName ?? '-'}</td>
                  <td className="p-3"><code>{log.path}</code></td>
                  <td className="p-3"><code>{log.requestedModel ?? log.model ?? '-'}</code></td>
                  <td className="p-3"><code>{log.upstreamModel ?? '-'}</code></td>
                  <td className="p-3"><Badge tone={statusTone(log.status)}>{log.status}</Badge></td>
                  <td className="p-3">{log.totalTokens ?? 0}</td>
                  <td className="p-3">{formatCurrency(log.estimatedCost, log.costCurrency)}</td>
                  <td className="p-3">{log.durationMs}ms</td>
                  <td className="max-w-80 truncate p-3 text-red-600" title={log.error ?? ''}>{log.error ?? '-'}</td>
                </tr>
              ))}
              {filteredLogs.length === 0 ? <tr><td className="p-6 text-center text-stone-500" colSpan={11}>{logs.length === 0 ? '暂无请求日志' : '当前过滤条件无结果'}</td></tr> : null}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex justify-center">
          <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 px-4 py-2 text-sm font-medium disabled:opacity-60" onClick={() => void loadMoreLogs()} disabled={!hasMoreLogs || loadingMoreLogs || !adminToken}>
            <RefreshCw size={16} /> {loadingMoreLogs ? '加载中...' : '加载更多日志'}
          </button>
        </div>
      </Card>
    </main>
  );
}
