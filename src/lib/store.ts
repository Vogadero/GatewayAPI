import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nanoid } from 'nanoid';
import type { ClientCredential, ClientCredentialInput, ClientCredentialSummary, GatewaySettings, GatewayState, ModelAlias, ModelAliasInput, ModelCost, ModelCostInput, Provider, ProviderInput, ProviderModelCache, ProviderSummary, RequestLog, RequestLogQuery, Tenant, TenantInput, UsageSummary } from './types';
import { type ProviderCapabilityKey } from './capabilities';
import { decryptSecret, encryptSecret, hashClientId, redactSensitiveText } from './security';
import { writeConfigSnapshot } from './config-snapshot';
import { appendAuditEvent, appendLogToDrizzle, deleteTenantFromDrizzle, incrementDailyUsage, listAuditEvents, listTenantsFromDrizzle, readConfigStateFromDrizzle, syncStateToDrizzle, upsertTenantToDrizzle } from './db/repository';
import { maybeAlertBudgets, maybeAlertErrorRate } from './alerts';
import { filterProvidersByTenant, rankProviderCandidates } from './provider-selection';
import { atomicWriteFile, localDateKey, normalizeProviderBaseUrl, nowIso } from './utils';
import { defaultSettings, emptyUsageSummary, resolveMaxLogs } from './store/defaults';
import { queryLogs } from './store/log-repo';
import {
  applyCreateAlias,
  applyCreateClient,
  applyCreateCost,
  applyCreateProvider,
  applyCreateTenant,
  applyDeleteAlias,
  applyDeleteClient,
  applyDeleteCost,
  applyDeleteModelCache,
  applyDeleteProvider,
  applyDeleteTenant,
  applySaveModelCache,
  applySetDefaultProvider,
  applyUpdateAlias,
  applyUpdateClient,
  applyUpdateCost,
  applyUpdateProvider,
  applyUpdateSettings,
  applyUpdateTenant,
  normalizeDefaults,
  toClientSummary,
  sanitizeModelPrefixes,
} from './store/mutators';
import {
  applyLogToClientDailyUsage,
  applyLogToDailyUsage,
  applyLogToTenantDailyUsage,
  calculateEstimatedCost,
  calculateMonthlyCost,
  calculateQuotaStatus as calculateQuotaStatusFromSlice,
  exactCostForModel,
  type QuotaStatus,
  usageDeltaFromLog,
} from './store/helpers';
export { defaultSettings, emptyUsageSummary, resolveMaxLogs };

const dataFile = join(process.cwd(), 'data', 'gateway-state.json');

const envProviderConfigs: Array<{
  id: string;
  name: string;
  kind: Provider['kind'];
  apiKeyEnv: string;
  baseUrlEnv: string;
  modelEnv: string;
  defaultBaseUrl: string;
  defaultModel: string;
}> = [
  {
    id: 'env-anthropic',
    name: 'Anthropic 环境变量',
    kind: 'anthropic',
    apiKeyEnv: 'GATEWAY_UPSTREAM_ANTHROPIC_API_KEY',
    baseUrlEnv: 'GATEWAY_UPSTREAM_ANTHROPIC_BASE_URL',
    modelEnv: 'GATEWAY_UPSTREAM_ANTHROPIC_MODEL',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-opus-4-8',
  },
  {
    id: 'env-openai-compatible',
    name: 'OpenAI-compatible 环境变量',
    kind: 'openai-compatible',
    apiKeyEnv: 'GATEWAY_UPSTREAM_OPENAI_API_KEY',
    baseUrlEnv: 'GATEWAY_UPSTREAM_OPENAI_BASE_URL',
    modelEnv: 'GATEWAY_UPSTREAM_OPENAI_MODEL',
    defaultBaseUrl: 'https://api.openai.com',
    defaultModel: 'gpt-4o',
  },
];

const envProviderIds = new Set(envProviderConfigs.map((config) => config.id));

/**
 * 从进程环境变量构造只存在于运行时的 Provider，方便无界面部署时直接启动代理。
 */
function createEnvProviders(): Provider[] {
  const createdAt = nowIso();
  return envProviderConfigs.flatMap((config) => {
    const apiKey = process.env[config.apiKeyEnv]?.trim();
    if (!apiKey) return [];

    return [{
      id: config.id,
      name: config.name,
      kind: config.kind,
      baseUrl: normalizeProviderBaseUrl(process.env[config.baseUrlEnv]?.trim() || config.defaultBaseUrl),
      apiKey,
      defaultModel: process.env[config.modelEnv]?.trim() || config.defaultModel,
      modelPrefixes: [],
      enabled: true,
      isDefault: true,
      tenantId: null,
      createdAt,
      updatedAt: createdAt,
    }];
  });
}

function withEnvProviders(providers: Provider[]) {
  const existingIds = new Set(providers.map((provider) => provider.id));
  const envProviders = createEnvProviders().filter((provider) => !existingIds.has(provider.id));
  return normalizeDefaults([...providers, ...envProviders]);
}

function withoutEnvProviders(state: GatewayState): GatewayState {
  // 环境变量 Provider 由运行时注入，不写入 JSON，避免把环境变量密钥固化到本地状态文件。
  return { ...state, providers: state.providers.filter((provider) => !envProviderIds.has(provider.id)) };
}

const createEmptyState = (): GatewayState => ({
  providers: withEnvProviders([]),
  logs: [],
  aliases: [],
  costs: [],
  clients: [],
  tenants: [],
  settings: defaultSettings,
  roundRobin: {},
  dailyUsage: {},
  clientDailyUsage: {},
  tenantDailyUsage: {},
  modelCaches: {},
});

function normalizeProvider(provider: Provider): Provider {
  return {
    ...provider,
    apiKey: decryptSecret(provider.apiKey),
    modelPrefixes: sanitizeModelPrefixes(provider.modelPrefixes),
    tenantId: provider.tenantId ?? null,
  };
}

function prepareProviderForPersistence(provider: Provider): Provider {
  return {
    ...provider,
    apiKey: encryptSecret(provider.apiKey),
    modelPrefixes: sanitizeModelPrefixes(provider.modelPrefixes),
  };
}

function applyRoundRobin(providers: Provider[], state: GatewayState, scope: string): { providers: Provider[]; changed: boolean } {
  if (providers.length <= 1 || state.settings.routingStrategy !== 'round-robin') {
    return { providers, changed: false };
  }

  const nextIndex = state.roundRobin[scope] ?? 0;
  // 推进游标：下次从下一个候选开始
  state.roundRobin[scope] = (nextIndex + 1) % providers.length;
  return {
    providers: providers.slice(nextIndex).concat(providers.slice(0, nextIndex)),
    changed: true,
  };
}

function toProviderSummary(provider: Provider, modelCaches: GatewayState['modelCaches'] = {}): ProviderSummary {
  // 管理端只需要知道是否已配置密钥，避免把上游 Key 返回给浏览器或日志工具。
  const { apiKey: _apiKey, ...safeProvider } = provider;
  return { ...safeProvider, hasApiKey: Boolean(provider.apiKey), isRuntime: envProviderIds.has(provider.id), modelCache: modelCaches[provider.id] };
}

type LogInput = Omit<
  RequestLog,
  'id' | 'createdAt' | 'inputTokens' | 'outputTokens' | 'totalTokens' | 'estimatedCost' | 'costCurrency' | 'requestedModel' | 'upstreamModel' | 'clientId' | 'tenantId'
> & Partial<Pick<RequestLog, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'estimatedCost' | 'costCurrency' | 'requestedModel' | 'upstreamModel' | 'clientId' | 'tenantId'>>;

/** 从完整 GatewayState 派生配额状态（适配 helpers 的切片入参）。 */
function calculateQuotaStatus(state: GatewayState): QuotaStatus {
  return calculateQuotaStatusFromSlice({
    settings: state.settings,
    logs: state.logs,
    dailyUsage: state.dailyUsage,
  });
}

/**
 * 写入日志前统一脱敏错误摘要，形成落盘前的第一道防线。
 * @param input 代理侧字段
 * @param costs 成本表（用于估算）
 */
function buildLog(input: LogInput, costs: ModelCost[]): RequestLog {
  const tokens = {
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    totalTokens: input.totalTokens ?? null,
  };
  const cost = input.estimatedCost === undefined
    ? calculateEstimatedCost(input.upstreamModel ?? input.model, tokens.inputTokens, tokens.outputTokens, costs)
    : { estimatedCost: input.estimatedCost, costCurrency: input.costCurrency ?? null };

  return {
    ...tokens,
    estimatedCost: cost.estimatedCost,
    costCurrency: cost.costCurrency,
    requestedModel: input.requestedModel ?? input.model,
    upstreamModel: input.upstreamModel ?? input.model,
    clientId: input.clientId ?? null,
    tenantId: input.tenantId ?? null,
    id: nanoid(12),
    createdAt: nowIso(),
    ...input,
    // 最后覆盖 error，确保脱敏结果不被 ...input 冲掉
    error: input.error ? redactSensitiveText(input.error) : null,
  };
}

/**
 * 本地状态仓库：JSON 热写 + Drizzle 配置/日志镜像 + 内存读缓存。
 *
 * @remarks
 * - 配置权威：优先 Drizzle，失败回退 JSON
 * - 日志权威查询：Drizzle；JSON 仅保留短期窗口
 * - runtimeOnly 写入跳过配置镜像，降低代理热路径成本
 */
export class JsonStore {
  private writeQueue: Promise<unknown> = Promise.resolve();
  private memoryState: GatewayState | null = null;
  private memoryVersion = 0;

  /** 丢弃内存缓存，下次 readState 会重新 hydrate。 */
  private invalidateMemory() {
    this.memoryState = null;
    this.memoryVersion += 1;
  }

  /**
   * 深拷贝状态，避免调用方就地修改污染缓存。
   * @param state 源状态
   */
  private cloneState(state: GatewayState): GatewayState {
    return structuredClone(state);
  }

  /**
   * 读取完整状态（带内存缓存）。
   * @returns 解密后的运行时状态（含环境变量 Provider）
   */
  async readState(): Promise<GatewayState> {
    if (this.memoryState) return this.cloneState(this.memoryState);

    // 优先从 Drizzle 主库读取配置；失败时回退 JSON，保证升级平滑。
    const drizzleConfig = await readConfigStateFromDrizzle().catch(() => null);
    let nextState: GatewayState;
    if (drizzleConfig) {
      try {
        const raw = await readFile(dataFile, 'utf8');
        const parsed = JSON.parse(raw) as GatewayState;
        nextState = {
          ...createEmptyState(),
          ...parsed,
          providers: withEnvProviders(drizzleConfig.providers.map(normalizeProvider)),
          aliases: drizzleConfig.aliases,
          costs: drizzleConfig.costs.map((cost) => ({ ...cost, monthlyBudget: cost.monthlyBudget ?? null })),
          clients: drizzleConfig.clients.map((client) => ({ ...client, tenantId: client.tenantId ?? null })),
          // 租户表在 Drizzle 配置层；JSON 旧文件可能没有 tenants
          tenants: drizzleConfig.tenants ?? parsed.tenants ?? [],
          settings: { ...defaultSettings, ...drizzleConfig.settings },
          modelCaches: drizzleConfig.modelCaches,
          dailyUsage: parsed.dailyUsage ?? {},
          clientDailyUsage: parsed.clientDailyUsage ?? {},
          tenantDailyUsage: parsed.tenantDailyUsage ?? {},
          logs: parsed.logs ?? [],
          roundRobin: parsed.roundRobin ?? {},
        };
      } catch {
        nextState = {
          ...createEmptyState(),
          providers: withEnvProviders(drizzleConfig.providers.map(normalizeProvider)),
          aliases: drizzleConfig.aliases,
          costs: drizzleConfig.costs.map((cost) => ({ ...cost, monthlyBudget: cost.monthlyBudget ?? null })),
          clients: drizzleConfig.clients.map((client) => ({ ...client, tenantId: client.tenantId ?? null })),
          tenants: drizzleConfig.tenants ?? [],
          settings: { ...defaultSettings, ...drizzleConfig.settings },
          modelCaches: drizzleConfig.modelCaches,
        };
      }
    } else {
      try {
        const raw = await readFile(dataFile, 'utf8');
        const parsed = { ...createEmptyState(), ...JSON.parse(raw) } as GatewayState;
        const settings = { ...defaultSettings, ...parsed.settings };
        nextState = {
          ...parsed,
          settings,
          costs: (parsed.costs ?? []).map((cost) => ({ ...cost, monthlyBudget: cost.monthlyBudget ?? null })),
          clients: (parsed.clients ?? []).map((client) => ({ ...client, tenantId: client.tenantId ?? null })),
          tenants: parsed.tenants ?? [],
          dailyUsage: parsed.dailyUsage ?? {},
          clientDailyUsage: parsed.clientDailyUsage ?? {},
          tenantDailyUsage: parsed.tenantDailyUsage ?? {},
          modelCaches: parsed.modelCaches ?? {},
          providers: withEnvProviders((parsed.providers ?? []).map((provider) => normalizeProvider({ ...provider, tenantId: provider.tenantId ?? null }))),
        };
      } catch {
        nextState = createEmptyState();
      }
    }

    this.memoryState = nextState;
    return this.cloneState(nextState);
  }

  /**
   * 写入状态。runtimeOnly=true 时只更新 JSON（日志/配额/游标），不重写配置镜像，降低热路径成本。
   */
  async writeState(state: GatewayState, options?: { runtimeOnly?: boolean }) {
    const persistedState = withoutEnvProviders(state);
    const providers = normalizeDefaults(persistedState.providers).map(prepareProviderForPersistence);
    const serialized = JSON.stringify({ ...persistedState, settings: { ...defaultSettings, ...persistedState.settings }, providers }, null, 2);
    // 先写临时文件再 rename，降低进程中断导致 gateway-state.json 半写入的概率。
    await atomicWriteFile(dataFile, serialized, 'utf8');
    // 内存缓存保留解密后的运行时状态，供后续读路径复用。
    this.memoryState = {
      ...state,
      providers: withEnvProviders(withoutEnvProviders(state).providers),
    };
    this.memoryVersion += 1;
    if (options?.runtimeOnly) return;
    // 配置层快照与 Drizzle 镜像失败不影响主状态写入。
    void writeConfigSnapshot({ ...persistedState, providers }).catch(() => undefined);
    void syncStateToDrizzle({ ...persistedState, providers }).catch(() => undefined);
  }

  /**
   * 串行化 read-mutate-write，避免并发日志与 Provider 修改互相覆盖。
   * runtimeOnly 用于日志/配额/轮询游标，避免每次请求都全量同步配置镜像。
   */
  private async mutateState<T>(mutator: (state: GatewayState) => T | Promise<T>, options?: { runtimeOnly?: boolean }) {
    const run = async () => {
      const state = await this.readState();
      const result = await mutator(state);
      await this.writeState(state, options);
      return result;
    };
    const next = this.writeQueue.then(run, run);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  /** 列出 Provider；可选按租户过滤（含全局）。 */
  async listProviders(tenantId?: string | null) {
    const providers = (await this.readState()).providers;
    return filterProvidersByTenant(providers, tenantId);
  }

  /** 列出脱敏 Provider 摘要（含 modelCache）。 */
  async listProviderSummaries(tenantId?: string | null) {
    const state = await this.readState();
    return filterProvidersByTenant(state.providers, tenantId).map((provider) => toProviderSummary(provider, state.modelCaches));
  }

  /** 读取合并默认值后的设置。 */
  async getSettings() {
    return (await this.readState()).settings;
  }

  async updateSettings(input: Partial<GatewaySettings>) {
    return this.mutateState((state) => applyUpdateSettings(state, input));
  }

  /** 列出模型别名。 */
  async listAliases() {
    return (await this.readState()).aliases;
  }

  async createAlias(input: ModelAliasInput) {
    return this.mutateState((state) => applyCreateAlias(state, input));
  }

  /** 更新模型别名；不存在返回 null。 */
  async updateAlias(id: string, input: Partial<ModelAliasInput>) {
    return this.mutateState((state) => applyUpdateAlias(state, id, input));
  }

  /** 删除模型别名。 */
  async deleteAlias(id: string) {
    return this.mutateState((state) => applyDeleteAlias(state, id));
  }

  /**
   * 解析请求模型别名。
   * @returns requested/upstream/providerId；无别名时 upstream=原模型
   */
  async resolveAlias(model: string | null) {
    if (!model) return { requestedModel: null, upstreamModel: null, providerId: null };
    const alias = (await this.readState()).aliases.find((item) => item.name === model);
    return {
      requestedModel: model,
      upstreamModel: alias?.targetModel ?? model,
      providerId: alias?.providerId ?? null,
    };
  }

  /** 列出模型成本表。 */
  async listCosts() {
    return (await this.readState()).costs;
  }

  async createCost(input: ModelCostInput) {
    return this.mutateState((state) => applyCreateCost(state, input));
  }

  /** 更新模型成本；不存在返回 null。 */
  async updateCost(id: string, input: Partial<ModelCostInput>) {
    return this.mutateState((state) => applyUpdateCost(state, id, input));
  }

  /** 删除模型成本。 */
  async deleteCost(id: string) {
    return this.mutateState((state) => applyDeleteCost(state, id));
  }

  /** 列出客户端凭证摘要；可选租户过滤。 */
  async listClients(tenantId?: string | null) {
    const clients = (await this.readState()).clients;
    const scoped = tenantId ? clients.filter((client) => client.tenantId === tenantId || client.tenantId == null) : clients;
    return scoped.map(toClientSummary);
  }

  /**
   * 创建客户端独立 token。
   * @returns summary + 明文 token（仅创建时返回一次）
   */
  async createClient(input: ClientCredentialInput) {
    return this.mutateState((state) => applyCreateClient(state, input));
  }

  /** 更新客户端；token 可选轮换。 */
  async updateClient(id: string, input: Partial<ClientCredentialInput>) {
    return this.mutateState((state) => applyUpdateClient(state, id, input));
  }

  /** 删除客户端凭证。 */
  async deleteClient(id: string) {
    return this.mutateState((state) => applyDeleteClient(state, id));
  }

  /** 按明文 token 查找启用中的客户端（代理鉴权）。 */
  async findClientByToken(token: string) {
    const normalized = token.trim();
    const client = (await this.readState()).clients.find((item) => item.enabled && item.token === normalized);
    return client ?? null;
  }

  /** 获取默认 Provider；无默认则取同 kind 第一个启用项。 */
  async getDefaultProvider(kind?: Provider['kind']) {
    const providers = (await this.listProviders()).filter((provider) => provider.enabled);
    const scoped = kind ? providers.filter((provider) => provider.kind === kind) : providers;
    return scoped.find((provider) => provider.isDefault) ?? scoped[0] ?? null;
  }

  /** 按 id 取启用中的 Provider；可选校验 kind。 */
  async getProviderById(id: string, kind?: Provider['kind']) {
    const provider = (await this.listProviders()).find((item) => item.id === id && item.enabled);
    if (!provider || (kind && provider.kind !== kind)) return null;
    return provider;
  }

  /**
   * 根据请求模型选择 Provider 候选列表。优先精确模型，其次最长前缀，最后回退默认顺序。
   * priority / 单候选路径只读；仅 round-robin 需要推进游标时才写状态。
   *
   * @param options.kind endpoint 推导的协议类型
   * @param options.model 上游模型名（已解析别名）
   * @param options.providerId 显式绑定；命中后不 fallback
   * @param options.requiredCapability 能力预筛选
   * @param options.tenantId 租户 scope
   * @returns 有序候选列表
   * @sideEffect round-robin 时 runtimeOnly 写游标
   */
  async selectProviders(options: { kind?: Provider['kind']; model?: string | null; providerId?: string | null; requiredCapability?: ProviderCapabilityKey | null; tenantId?: string | null }) {
    const state = await this.readState();
    const ranked = rankProviderCandidates(state.providers, state.modelCaches, state.settings, options);
    if (!ranked.needsRoundRobin) return ranked.candidates;

    return this.mutateState((mutable) => {
      const rotated = applyRoundRobin(ranked.candidates, mutable, ranked.rrScope);
      return rotated.providers;
    }, { runtimeOnly: true });
  }

  async selectProvider(options: { kind?: Provider['kind']; model?: string | null; providerId?: string | null; requiredCapability?: ProviderCapabilityKey | null; tenantId?: string | null }) {
    return (await this.selectProviders(options))[0] ?? null;
  }

  toProviderSummary(provider: Provider) {
    return toProviderSummary(provider);
  }

  /** 创建 Provider；若同 kind 无默认项则自动 isDefault。 */
  async createProvider(input: ProviderInput) {
    return this.mutateState((state) => applyCreateProvider(state, input));
  }

  /** 更新 Provider；运行时 Provider 返回 null。 */
  async updateProvider(id: string, input: Partial<ProviderInput>) {
    return this.mutateState((state) => applyUpdateProvider(state, id, input, envProviderIds));
  }

  /** 删除 Provider 并清理 modelCache。 */
  async deleteProvider(id: string) {
    return this.mutateState((state) => applyDeleteProvider(state, id, envProviderIds));
  }

  /** 保存 /models 缓存（仅模型 ID 列表）。 */
  async saveProviderModelCache(input: ProviderModelCache) {
    return this.mutateState((state) => applySaveModelCache(state, input));
  }

  /** 清理指定 Provider 的模型缓存。 */
  async deleteProviderModelCache(providerId: string) {
    return this.mutateState((state) => applyDeleteModelCache(state, providerId));
  }

  /** 将指定 Provider 设为同 kind 默认项。 */
  async setDefaultProvider(id: string) {
    return this.mutateState((state) => applySetDefaultProvider(state, id, envProviderIds));
  }

  /**
   * 追加请求日志并更新配额计数。
   * @param input 代理侧日志字段
   * @returns 落盘后的 RequestLog
   * @sideEffect JSON 短期窗口、内存日用量、异步写 Drizzle 日志/配额
   */
  async appendLog(input: LogInput) {
    return this.mutateState((state) => {
      const log = buildLog(input, state.costs);
      state.logs = [log, ...state.logs].slice(0, resolveMaxLogs(state.settings));
      applyLogToDailyUsage(state.dailyUsage, log);
      applyLogToClientDailyUsage(state.clientDailyUsage, log);
      applyLogToTenantDailyUsage(state.tenantDailyUsage, log);

      // 主库 Drizzle 写失败不影响主链路
      void appendLogToDrizzle(log, resolveMaxLogs(state.settings)).catch(() => undefined);
      const dateKey = log.createdAt.slice(0, 10);
      const delta = usageDeltaFromLog(log);
      void incrementDailyUsage('global', dateKey, delta).catch(() => undefined);
      if (log.clientId) void incrementDailyUsage(`client:${log.clientId}`, dateKey, delta).catch(() => undefined);
      if (log.tenantId) void incrementDailyUsage(`tenant:${log.tenantId}`, dateKey, delta).catch(() => undefined);
      return log;
    }, { runtimeOnly: true });
  }

  /**
   * 查询日志：优先 Drizzle 主库，失败回退 JSON 短期窗口。
   * @param query limit 数字或完整筛选
   */
  async listLogs(query: number | RequestLogQuery = 100) {
    const state = await this.readState();
    return queryLogs({ query, memoryLogs: state.logs });
  }

  /**
   * 一次读取状态后派生配额/设置/客户端额度/模型预算/租户额度，避免代理热路径多次 readState。
   * @param input 客户端与模型上下文
   */
  async requestGateStatus(input: { clientId?: string | null; clientDailyTokenLimit?: number | null; model?: string | null; tenantId?: string | null }) {
    const state = await this.readState();
    const quota = calculateQuotaStatus(state);
    const clientId = input.clientId ?? null;
    const clientLimit = input.clientDailyTokenLimit === undefined ? state.settings.clientDailyTokenLimit : input.clientDailyTokenLimit;
    const quotaDate = localDateKey();
    const clientDailyTokens = clientId && clientLimit ? (state.clientDailyUsage[quotaDate]?.[clientId]?.totalTokens ?? 0) : 0;
    const clientDailyUsageRatio = clientId && clientLimit && clientLimit > 0 ? clientDailyTokens / clientLimit : null;
    const model = input.model ?? null;
    const cost = model ? exactCostForModel(model, state.costs) : null;
    const monthKey = quotaDate.slice(0, 7);
    const monthlyEstimatedCost = model ? calculateMonthlyCost(state.logs, monthKey, model) : 0;
    const monthlyBudget = cost?.monthlyBudget ?? null;
    const tenantId = input.tenantId ?? null;
    const tenant = tenantId ? (state.tenants ?? []).find((item) => item.id === tenantId && item.enabled) ?? null : null;
    const tenantLimit = tenant?.dailyTokenLimit ?? null;
    const tenantDailyTokens = tenantId && tenantLimit ? (state.tenantDailyUsage?.[quotaDate]?.[tenantId]?.totalTokens ?? 0) : 0;

    return {
      settings: state.settings,
      quota,
      clientQuota: {
        clientId,
        dailyTokenLimit: clientLimit,
        dailyTokens: clientDailyTokens,
        dailyUsageRatio: clientDailyUsageRatio,
        quotaExceeded: Boolean(clientDailyUsageRatio !== null && clientDailyUsageRatio >= 1),
        quotaDate,
      },
      tenantQuota: {
        tenantId,
        dailyTokenLimit: tenantLimit,
        dailyTokens: tenantDailyTokens,
        quotaExceeded: Boolean(tenantLimit && tenantLimit > 0 && tenantDailyTokens >= tenantLimit),
        quotaDate,
      },
      modelBudget: {
        model,
        monthlyBudget,
        monthlyEstimatedCost,
        exceeded: Boolean(monthlyBudget && monthlyBudget > 0 && monthlyEstimatedCost >= monthlyBudget),
        monthKey,
      },
    };
  }

  async quotaStatus() {
    return calculateQuotaStatus(await this.readState());
  }

  async clientQuotaStatus(clientId: string | null, overrideLimit?: number | null) {
    const state = await this.readState();
    const limit = overrideLimit === undefined ? state.settings.clientDailyTokenLimit : overrideLimit;
    if (!clientId || !limit) {
      return { clientId, dailyTokenLimit: limit, dailyTokens: 0, dailyUsageRatio: null, quotaExceeded: false, quotaDate: localDateKey() };
    }
    const quotaDate = localDateKey();
    const dailyTokens = state.clientDailyUsage[quotaDate]?.[clientId]?.totalTokens ?? 0;
    const dailyUsageRatio = limit > 0 ? dailyTokens / limit : null;
    return {
      clientId,
      dailyTokenLimit: limit,
      dailyTokens,
      dailyUsageRatio,
      quotaExceeded: Boolean(dailyUsageRatio !== null && dailyUsageRatio >= 1),
      quotaDate,
    };
  }

  async modelBudgetStatus(model: string | null) {
    const state = await this.readState();
    if (!model) return { model: null, monthlyBudget: null, monthlyEstimatedCost: 0, exceeded: false, monthKey: localDateKey().slice(0, 7) };
    const cost = exactCostForModel(model, state.costs);
    const monthKey = localDateKey().slice(0, 7);
    const monthlyEstimatedCost = calculateMonthlyCost(state.logs, monthKey, model);
    const monthlyBudget = cost?.monthlyBudget ?? null;
    return {
      model,
      monthlyBudget,
      monthlyEstimatedCost,
      exceeded: Boolean(monthlyBudget && monthlyBudget > 0 && monthlyEstimatedCost >= monthlyBudget),
      monthKey,
    };
  }

  /**
   * 聚合当前 JSON 日志窗口的用量，并异步触发预算/错误率告警。
   * @sideEffect 可能发送 webhook/SMTP 告警
   */
  async usageSummary(): Promise<UsageSummary> {
    const state = await this.readState();
    const logs = state.logs;
    const summary: UsageSummary = {
      ...calculateQuotaStatus(state),
      requestCount: logs.length,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
      currency: null,
      clientDailyTokenLimit: state.settings.clientDailyTokenLimit,
      byClient: [],
      byProvider: [],
      byModel: [],
    };
    const providerGroups = new Map<string, UsageSummary['byProvider'][number]>();
    const modelGroups = new Map<string, UsageSummary['byModel'][number]>();
    const clientGroups = new Map<string, UsageSummary['byClient'][number]>();
    const monthKey = summary.monthKey;
    const budgets = new Map(state.costs.map((cost) => [cost.model, cost.monthlyBudget ?? null]));
    // 单次扫描累计全局与分组，避免多次 O(n) 遍历
    let monthlyCostByModel = new Map<string, number>();

    for (const log of logs) {
      const inputTokens = log.inputTokens ?? 0;
      const outputTokens = log.outputTokens ?? 0;
      const totalTokens = log.totalTokens ?? inputTokens + outputTokens;
      const estimatedCost = log.estimatedCost ?? 0;
      summary.inputTokens += inputTokens;
      summary.outputTokens += outputTokens;
      summary.totalTokens += totalTokens;
      summary.estimatedCost += estimatedCost;
      summary.currency ??= log.costCurrency;

      // 本月模型成本（供 budgetExceeded）
      if (log.createdAt.startsWith(monthKey)) {
        const mk = log.upstreamModel ?? log.model ?? '未知模型';
        monthlyCostByModel.set(mk, (monthlyCostByModel.get(mk) ?? 0) + estimatedCost);
      }

      const providerKey = log.providerId ?? 'unknown';
      const providerGroup = providerGroups.get(providerKey) ?? {
        providerId: log.providerId,
        providerName: log.providerName ?? '未知 Provider',
        requestCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCost: 0,
        currency: null,
      };
      providerGroup.requestCount += 1;
      providerGroup.inputTokens += inputTokens;
      providerGroup.outputTokens += outputTokens;
      providerGroup.totalTokens += totalTokens;
      providerGroup.estimatedCost += estimatedCost;
      providerGroup.currency ??= log.costCurrency;
      providerGroups.set(providerKey, providerGroup);

      const modelKey = log.model ?? '未知模型';
      const modelGroup = modelGroups.get(modelKey) ?? {
        model: modelKey,
        requestCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCost: 0,
        currency: null,
        monthlyBudget: budgets.get(modelKey) ?? null,
        budgetExceeded: false,
      };
      modelGroup.requestCount += 1;
      modelGroup.inputTokens += inputTokens;
      modelGroup.outputTokens += outputTokens;
      modelGroup.totalTokens += totalTokens;
      modelGroup.estimatedCost += estimatedCost;
      modelGroup.currency ??= log.costCurrency;
      modelGroups.set(modelKey, modelGroup);

      if (log.clientId) {
        const clientGroup = clientGroups.get(log.clientId) ?? {
          clientId: log.clientId,
          requestCount: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          estimatedCost: 0,
          currency: null,
        };
        clientGroup.requestCount += 1;
        clientGroup.inputTokens += inputTokens;
        clientGroup.outputTokens += outputTokens;
        clientGroup.totalTokens += totalTokens;
        clientGroup.estimatedCost += estimatedCost;
        clientGroup.currency ??= log.costCurrency;
        clientGroups.set(log.clientId, clientGroup);
      }
    }

    summary.byProvider = [...providerGroups.values()].sort((left, right) => right.totalTokens - left.totalTokens);
    summary.byModel = [...modelGroups.values()].map((item) => {
      const monthlyCost = monthlyCostByModel.get(item.model) ?? 0;
      const monthlyBudget = item.monthlyBudget;
      return {
        ...item,
        budgetExceeded: Boolean(monthlyBudget && monthlyBudget > 0 && monthlyCost >= monthlyBudget),
      };
    }).sort((left, right) => right.totalTokens - left.totalTokens);
    summary.byClient = [...clientGroups.values()].sort((left, right) => right.totalTokens - left.totalTokens);

    // 预算/错误率告警异步发送，不阻塞 usage 查询
    void maybeAlertBudgets(state.settings, {
      softWarning: summary.softWarning,
      monthlySoftWarning: summary.monthlySoftWarning,
      monthlyHardExceeded: summary.monthlyHardExceeded,
      quotaExceeded: summary.quotaExceeded,
      dailyTokens: summary.dailyTokens,
      monthlyEstimatedCost: summary.monthlyEstimatedCost,
    }).catch(() => undefined);
    let errored = 0;
    let durationSum = 0;
    for (const log of logs) {
      if (log.error || log.status >= 400) errored += 1;
      durationSum += log.durationMs;
    }
    const averageLatencyMs = logs.length ? Math.round(durationSum / logs.length) : 0;
    void maybeAlertErrorRate(state.settings, {
      total: logs.length,
      errored,
      averageLatencyMs,
    }).catch(() => undefined);

    return summary;
  }

  /**
   * 列出租户；内存为空时回退 Drizzle。
   */
  async listTenants() {
    const state = await this.readState();
    if (state.tenants?.length) return state.tenants;
    return listTenantsFromDrizzle();
  }

  async createTenant(input: TenantInput) {
    return this.mutateState(async (state) => {
      const tenant = applyCreateTenant(state, input);
      await upsertTenantToDrizzle(tenant);
      await appendAuditEvent({ id: nanoid(12), tenantId: tenant.id, actor: 'admin', action: 'tenant.create', detail: tenant.name, createdAt: tenant.createdAt });
      return tenant;
    });
  }

  async updateTenant(id: string, input: Partial<TenantInput>) {
    return this.mutateState(async (state) => {
      const updated = applyUpdateTenant(state, id, input);
      if (!updated) return null;
      await upsertTenantToDrizzle(updated);
      await appendAuditEvent({ id: nanoid(12), tenantId: id, actor: 'admin', action: 'tenant.update', detail: updated.name, createdAt: nowIso() });
      return updated;
    });
  }

  async deleteTenant(id: string) {
    return this.mutateState(async (state) => {
      const deleted = applyDeleteTenant(state, id);
      if (deleted) {
        await deleteTenantFromDrizzle(id);
        await appendAuditEvent({ id: nanoid(12), tenantId: id, actor: 'admin', action: 'tenant.delete', detail: id, createdAt: nowIso() });
      }
      return deleted;
    });
  }

  async tenantQuotaStatus(tenantId: string | null) {
    const state = await this.readState();
    if (!tenantId) return { tenantId: null, dailyTokenLimit: null, dailyTokens: 0, quotaExceeded: false, quotaDate: localDateKey() };
    const tenant = (state.tenants ?? []).find((item) => item.id === tenantId && item.enabled) ?? null;
    const limit = tenant?.dailyTokenLimit ?? null;
    const quotaDate = localDateKey();
    const dailyTokens = state.tenantDailyUsage?.[quotaDate]?.[tenantId]?.totalTokens ?? 0;
    return {
      tenantId,
      dailyTokenLimit: limit,
      dailyTokens,
      quotaExceeded: Boolean(limit && limit > 0 && dailyTokens >= limit),
      quotaDate,
    };
  }

  async listAudit(limit = 100, tenantId?: string | null) {
    return listAuditEvents(limit, tenantId);
  }


}

export const store = new JsonStore();
