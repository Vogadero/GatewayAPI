import { and, desc, eq, gte, like, lte, or, sql } from 'drizzle-orm';
import type {
  AuditEvent,
  ClientCredential,
  DailyUsageCounter,
  GatewaySettings,
  GatewayState,
  ModelAlias,
  ModelCost,
  Provider,
  ProviderModelCache,
  RequestLog,
  RequestLogQuery,
  Tenant,
} from '../types';
import { db, drizzleClient } from './client';
import * as tables from './schema';

let schemaReady: Promise<void> | null = null;

/**
 * 确保 Drizzle/libsql 主库表存在。用原生 SQL 规避迁移脚本在 Windows 上的额外依赖。
 */
export async function ensureDrizzleSchema() {
  if (schemaReady) return schemaReady;
  schemaReady = (async () => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        default_model TEXT NOT NULL,
        model_prefixes TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        tenant_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS aliases (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_model TEXT NOT NULL,
        provider_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS costs (
        id TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        input_per_million REAL NOT NULL,
        output_per_million REAL NOT NULL,
        currency TEXT NOT NULL,
        monthly_budget REAL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token TEXT NOT NULL,
        client_id TEXT NOT NULL,
        daily_token_limit INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        tenant_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS settings (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS model_caches (
        provider_id TEXT PRIMARY KEY,
        models TEXT NOT NULL DEFAULT '[]',
        checked_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS request_logs (
        id TEXT PRIMARY KEY,
        provider_id TEXT,
        provider_name TEXT,
        path TEXT NOT NULL,
        method TEXT NOT NULL,
        model TEXT,
        requested_model TEXT,
        upstream_model TEXT,
        status INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        input_tokens INTEGER,
        output_tokens INTEGER,
        total_tokens INTEGER,
        estimated_cost REAL,
        cost_currency TEXT,
        error TEXT,
        client_id TEXT,
        tenant_id TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS daily_usage (
        scope TEXT NOT NULL,
        date_key TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        request_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, date_key)
      )`,
      `CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        daily_token_limit INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        tenant_id TEXT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        detail TEXT,
        created_at TEXT NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS idx_request_logs_created_at ON request_logs(created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_request_logs_path ON request_logs(path)`,
      `CREATE INDEX IF NOT EXISTS idx_request_logs_client_id ON request_logs(client_id)`,
      `CREATE INDEX IF NOT EXISTS idx_request_logs_tenant_id ON request_logs(tenant_id)`,
      `CREATE INDEX IF NOT EXISTS idx_audit_events_created_at ON audit_events(created_at)`,
    ];

    for (const statement of statements) {
      await drizzleClient.execute(statement);
    }

    // 兼容旧库列
    const alters = [
      'ALTER TABLE providers ADD COLUMN tenant_id TEXT',
      'ALTER TABLE clients ADD COLUMN tenant_id TEXT',
      'ALTER TABLE request_logs ADD COLUMN tenant_id TEXT',
      'ALTER TABLE request_logs ADD COLUMN client_id TEXT',
    ];
    for (const statement of alters) {
      try { await drizzleClient.execute(statement); } catch { /* exists */ }
    }
  })();
  return schemaReady;
}

function parseJsonArray(value: string | null | undefined) {
  if (!value) return [] as string[];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [] as string[];
  }
}

/**
 * 从 GatewayState 同步配置到 Drizzle 主库（不含日志/日用量，避免热路径全量 wipe）。
 */
export async function syncStateToDrizzle(state: GatewayState) {
  await ensureDrizzleSchema();

  await drizzleClient.execute('DELETE FROM providers');
  await drizzleClient.execute('DELETE FROM aliases');
  await drizzleClient.execute('DELETE FROM costs');
  await drizzleClient.execute('DELETE FROM clients');
  await drizzleClient.execute('DELETE FROM model_caches');
  await drizzleClient.execute('DELETE FROM tenants');
  await drizzleClient.execute("DELETE FROM settings WHERE id = 'default'");

  if (state.providers.length) {
    await db.insert(tables.providers).values(state.providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      kind: provider.kind,
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      defaultModel: provider.defaultModel,
      modelPrefixes: JSON.stringify(provider.modelPrefixes ?? []),
      enabled: provider.enabled,
      isDefault: provider.isDefault,
      tenantId: provider.tenantId ?? null,
      createdAt: provider.createdAt,
      updatedAt: provider.updatedAt,
    })));
  }

  if (state.aliases.length) {
    await db.insert(tables.aliases).values(state.aliases.map((alias) => ({
      id: alias.id,
      name: alias.name,
      targetModel: alias.targetModel,
      providerId: alias.providerId,
      createdAt: alias.createdAt,
      updatedAt: alias.updatedAt,
    })));
  }

  if (state.costs.length) {
    await db.insert(tables.costs).values(state.costs.map((cost) => ({
      id: cost.id,
      model: cost.model,
      inputPerMillion: cost.inputPerMillion,
      outputPerMillion: cost.outputPerMillion,
      currency: cost.currency,
      monthlyBudget: cost.monthlyBudget,
      createdAt: cost.createdAt,
      updatedAt: cost.updatedAt,
    })));
  }

  if (state.clients.length) {
    await db.insert(tables.clients).values(state.clients.map((client) => ({
      id: client.id,
      name: client.name,
      token: client.token,
      clientId: client.clientId,
      dailyTokenLimit: client.dailyTokenLimit,
      enabled: client.enabled,
      tenantId: client.tenantId ?? null,
      createdAt: client.createdAt,
      updatedAt: client.updatedAt,
    })));
  }

  if ((state.tenants ?? []).length) {
    await db.insert(tables.tenants).values(state.tenants.map((tenant) => ({
      id: tenant.id,
      name: tenant.name,
      dailyTokenLimit: tenant.dailyTokenLimit,
      enabled: tenant.enabled,
      notes: tenant.notes,
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt,
    })));
  }

  const cacheEntries = Object.values(state.modelCaches ?? {});
  if (cacheEntries.length) {
    await db.insert(tables.modelCaches).values(cacheEntries.map((cache) => ({
      providerId: cache.providerId,
      models: JSON.stringify(cache.models ?? []),
      checkedAt: cache.checkedAt,
    })));
  }

  await db.insert(tables.settings).values({
    id: 'default',
    payload: JSON.stringify(state.settings),
  });
}

/**
 * 从 Drizzle 主库读取完整配置态；失败返回 null，由上层回退 JSON。
 */
export async function readConfigStateFromDrizzle(): Promise<Pick<GatewayState, 'providers' | 'aliases' | 'costs' | 'clients' | 'settings' | 'modelCaches' | 'tenants'> | null> {
  try {
    await ensureDrizzleSchema();
    const [providerRows, aliasRows, costRows, clientRows, settingsRows, cacheRows, tenantRows] = await Promise.all([
      db.select().from(tables.providers),
      db.select().from(tables.aliases),
      db.select().from(tables.costs),
      db.select().from(tables.clients),
      db.select().from(tables.settings).where(eq(tables.settings.id, 'default')).limit(1),
      db.select().from(tables.modelCaches),
      db.select().from(tables.tenants),
    ]);

    if (!settingsRows[0] && providerRows.length === 0 && clientRows.length === 0) {
      return null;
    }

    const providers: Provider[] = providerRows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind as Provider['kind'],
      baseUrl: row.baseUrl,
      apiKey: row.apiKey,
      defaultModel: row.defaultModel,
      modelPrefixes: parseJsonArray(row.modelPrefixes),
      enabled: Boolean(row.enabled),
      isDefault: Boolean(row.isDefault),
      tenantId: row.tenantId ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));

    const aliases: ModelAlias[] = aliasRows.map((row) => ({
      id: row.id,
      name: row.name,
      targetModel: row.targetModel,
      providerId: row.providerId ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));

    const costs: ModelCost[] = costRows.map((row) => ({
      id: row.id,
      model: row.model,
      inputPerMillion: row.inputPerMillion,
      outputPerMillion: row.outputPerMillion,
      currency: row.currency,
      monthlyBudget: row.monthlyBudget ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));

    const clients: ClientCredential[] = clientRows.map((row) => ({
      id: row.id,
      name: row.name,
      token: row.token,
      clientId: row.clientId,
      dailyTokenLimit: row.dailyTokenLimit ?? null,
      enabled: Boolean(row.enabled),
      tenantId: row.tenantId ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));

    const tenants: Tenant[] = tenantRows.map((row) => ({
      id: row.id,
      name: row.name,
      dailyTokenLimit: row.dailyTokenLimit ?? null,
      enabled: Boolean(row.enabled),
      notes: row.notes ?? null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));

    let settings: GatewaySettings | null = null;
    if (settingsRows[0]) {
      try {
        settings = JSON.parse(settingsRows[0].payload) as GatewaySettings;
      } catch {
        settings = null;
      }
    }

    const modelCaches: Record<string, ProviderModelCache> = {};
    for (const row of cacheRows) {
      modelCaches[row.providerId] = {
        providerId: row.providerId,
        models: parseJsonArray(row.models),
        checkedAt: row.checkedAt,
      };
    }

    if (!settings) return null;
    return { providers, aliases, costs, clients, settings, modelCaches, tenants };
  } catch {
    return null;
  }
}

function mapLogRow(row: typeof tables.requestLogs.$inferSelect): RequestLog {
  return {
    id: row.id,
    providerId: row.providerId ?? null,
    providerName: row.providerName ?? null,
    path: row.path,
    method: row.method,
    model: row.model ?? null,
    requestedModel: row.requestedModel ?? null,
    upstreamModel: row.upstreamModel ?? null,
    status: row.status,
    durationMs: row.durationMs,
    inputTokens: row.inputTokens ?? null,
    outputTokens: row.outputTokens ?? null,
    totalTokens: row.totalTokens ?? null,
    estimatedCost: row.estimatedCost ?? null,
    costCurrency: row.costCurrency ?? null,
    error: row.error ?? null,
    clientId: row.clientId ?? null,
    tenantId: row.tenantId ?? null,
    createdAt: row.createdAt,
  };
}

/**
 * 将 RequestLogQuery 编译为 Drizzle where 条件（list 与 count 共用，避免筛选漂移）。
 * @param query 管理端筛选
 */
function buildLogConditions(query: RequestLogQuery) {
  const conditions = [] as Array<ReturnType<typeof eq> | ReturnType<typeof and> | ReturnType<typeof or> | ReturnType<typeof gte> | ReturnType<typeof lte> | ReturnType<typeof like>>;
  if (query.providerId) conditions.push(eq(tables.requestLogs.providerId, query.providerId));
  if (query.clientId) conditions.push(eq(tables.requestLogs.clientId, query.clientId));
  if (query.tenantId) conditions.push(eq(tables.requestLogs.tenantId, query.tenantId));
  if (query.from) conditions.push(gte(tables.requestLogs.createdAt, query.from));
  if (query.to) conditions.push(lte(tables.requestLogs.createdAt, query.to));
  if (query.path?.trim()) conditions.push(like(tables.requestLogs.path, `%${query.path.trim()}%`));
  if (query.model?.trim()) {
    const likeValue = `%${query.model.trim()}%`;
    conditions.push(or(
      like(tables.requestLogs.model, likeValue),
      like(tables.requestLogs.requestedModel, likeValue),
      like(tables.requestLogs.upstreamModel, likeValue),
    )!);
  }
  if (query.status === '2xx') conditions.push(and(gte(tables.requestLogs.status, 200), lte(tables.requestLogs.status, 299))!);
  if (query.status === '4xx') conditions.push(and(gte(tables.requestLogs.status, 400), lte(tables.requestLogs.status, 499))!);
  if (query.status === '5xx') conditions.push(gte(tables.requestLogs.status, 500));
  if (query.status === 'error') {
    conditions.push(or(
      gte(tables.requestLogs.status, 400),
      sql`${tables.requestLogs.error} IS NOT NULL AND ${tables.requestLogs.error} != ''`,
    )!);
  }
  return conditions.length ? and(...conditions) : undefined;
}

/**
 * 将请求日志写入 Drizzle 主库，并裁剪超长历史。
 * @param log 已脱敏日志
 * @param maxLogs JSON 窗口上限；长期库保留约 maxLogs*3
 * @sideEffect INSERT + 可能 DELETE 旧行
 */
export async function appendLogToDrizzle(log: RequestLog, maxLogs = 2000) {
  await ensureDrizzleSchema();
  await db.insert(tables.requestLogs).values({
    id: log.id,
    providerId: log.providerId,
    providerName: log.providerName,
    path: log.path,
    method: log.method,
    model: log.model,
    requestedModel: log.requestedModel,
    upstreamModel: log.upstreamModel,
    status: log.status,
    durationMs: log.durationMs,
    inputTokens: log.inputTokens,
    outputTokens: log.outputTokens,
    totalTokens: log.totalTokens,
    estimatedCost: log.estimatedCost,
    costCurrency: log.costCurrency,
    error: log.error,
    clientId: log.clientId,
    tenantId: log.tenantId,
    createdAt: log.createdAt,
  }).onConflictDoNothing();

  // 控制体积：保留最近 maxLogs * 3 条长期日志（比 JSON 窗口更大）
  const keep = Math.max(300, Math.min(10000, maxLogs * 3));
  await drizzleClient.execute({
    sql: `DELETE FROM request_logs WHERE id IN (
      SELECT id FROM request_logs ORDER BY created_at DESC LIMIT -1 OFFSET ?
    )`,
    args: [keep],
  });
}

/**
 * 按筛选条件列出日志（新到旧）。
 * @param query limit 默认 100，最大 500
 */
export async function listLogsFromDrizzle(query: RequestLogQuery = {}) {
  await ensureDrizzleSchema();
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const offset = Math.max(query.offset ?? 0, 0);
  const where = buildLogConditions(query);
  const rows = await db.select().from(tables.requestLogs).where(where).orderBy(desc(tables.requestLogs.createdAt)).limit(limit).offset(offset);
  return rows.map(mapLogRow);
}

/**
 * 覆盖写入某 scope 某日的完整计数。
 * @param scope `global` | `client:id` | `tenant:id`
 */
export async function upsertDailyUsageCounter(scope: string, dateKey: string, counter: DailyUsageCounter) {
  await ensureDrizzleSchema();
  await drizzleClient.execute({
    sql: `INSERT INTO daily_usage (scope, date_key, input_tokens, output_tokens, total_tokens, request_count)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(scope, date_key) DO UPDATE SET
            input_tokens = excluded.input_tokens,
            output_tokens = excluded.output_tokens,
            total_tokens = excluded.total_tokens,
            request_count = excluded.request_count`,
    args: [scope, dateKey, counter.inputTokens, counter.outputTokens, counter.totalTokens, counter.requestCount],
  });
}

/**
 * 对日用量做原子增量（代理热路径）。
 * @param scope 计数作用域
 * @param dateKey 本地日期 YYYY-MM-DD
 * @param delta 单次请求增量
 */
export async function incrementDailyUsage(scope: string, dateKey: string, delta: DailyUsageCounter) {
  await ensureDrizzleSchema();
  await drizzleClient.execute({
    sql: `INSERT INTO daily_usage (scope, date_key, input_tokens, output_tokens, total_tokens, request_count)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(scope, date_key) DO UPDATE SET
            input_tokens = input_tokens + excluded.input_tokens,
            output_tokens = output_tokens + excluded.output_tokens,
            total_tokens = total_tokens + excluded.total_tokens,
            request_count = request_count + excluded.request_count`,
    args: [scope, dateKey, delta.inputTokens, delta.outputTokens, delta.totalTokens, delta.requestCount],
  });
}

/**
 * 将 daily_usage 表还原为内存三层映射，供 hydrate 使用。
 */
export async function readDailyUsageMaps(): Promise<{
  dailyUsage: Record<string, DailyUsageCounter>;
  clientDailyUsage: Record<string, Record<string, DailyUsageCounter>>;
  tenantDailyUsage: Record<string, Record<string, DailyUsageCounter>>;
}> {
  await ensureDrizzleSchema();
  const rows = await db.select().from(tables.dailyUsage);
  const dailyUsage: Record<string, DailyUsageCounter> = {};
  const clientDailyUsage: Record<string, Record<string, DailyUsageCounter>> = {};
  const tenantDailyUsage: Record<string, Record<string, DailyUsageCounter>> = {};

  for (const row of rows) {
    const counter: DailyUsageCounter = {
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      totalTokens: row.totalTokens,
      requestCount: row.requestCount,
    };
    if (row.scope === 'global') {
      dailyUsage[row.dateKey] = counter;
      continue;
    }
    if (row.scope.startsWith('client:')) {
      const clientId = row.scope.slice('client:'.length);
      clientDailyUsage[row.dateKey] ??= {};
      clientDailyUsage[row.dateKey][clientId] = counter;
      continue;
    }
    if (row.scope.startsWith('tenant:')) {
      const tenantId = row.scope.slice('tenant:'.length);
      tenantDailyUsage[row.dateKey] ??= {};
      tenantDailyUsage[row.dateKey][tenantId] = counter;
    }
  }

  return { dailyUsage, clientDailyUsage, tenantDailyUsage };
}

export async function listTenantsFromDrizzle() {
  await ensureDrizzleSchema();
  const rows = await db.select().from(tables.tenants);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    dailyTokenLimit: row.dailyTokenLimit ?? null,
    enabled: Boolean(row.enabled),
    notes: row.notes ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  })) satisfies Tenant[];
}

export async function upsertTenantToDrizzle(tenant: Tenant) {
  await ensureDrizzleSchema();
  await drizzleClient.execute({
    sql: `INSERT INTO tenants (id, name, daily_token_limit, enabled, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            daily_token_limit = excluded.daily_token_limit,
            enabled = excluded.enabled,
            notes = excluded.notes,
            updated_at = excluded.updated_at`,
    args: [tenant.id, tenant.name, tenant.dailyTokenLimit, tenant.enabled ? 1 : 0, tenant.notes, tenant.createdAt, tenant.updatedAt],
  });
}

export async function deleteTenantFromDrizzle(id: string) {
  await ensureDrizzleSchema();
  await db.delete(tables.tenants).where(eq(tables.tenants.id, id));
}

export async function appendAuditEvent(event: AuditEvent) {
  await ensureDrizzleSchema();
  await db.insert(tables.auditEvents).values({
    id: event.id,
    tenantId: event.tenantId,
    actor: event.actor,
    action: event.action,
    detail: event.detail,
    createdAt: event.createdAt,
  });
}

export async function listAuditEvents(limit = 100, tenantId?: string | null) {
  await ensureDrizzleSchema();
  const rows = tenantId
    ? await db.select().from(tables.auditEvents).where(eq(tables.auditEvents.tenantId, tenantId)).orderBy(desc(tables.auditEvents.createdAt)).limit(limit)
    : await db.select().from(tables.auditEvents).orderBy(desc(tables.auditEvents.createdAt)).limit(limit);
  return rows.map((row) => ({
    id: row.id,
    tenantId: row.tenantId ?? null,
    actor: row.actor,
    action: row.action,
    detail: row.detail ?? null,
    createdAt: row.createdAt,
  })) satisfies AuditEvent[];
}

/**
 * 统计满足筛选的日志条数（与 list 共用条件编译）。
 */
export async function countLogsFromDrizzle(query: RequestLogQuery = {}) {
  await ensureDrizzleSchema();
  const where = buildLogConditions(query);
  const rows = await db.select({ count: sql<number>`count(*)` }).from(tables.requestLogs).where(where);
  return Number(rows[0]?.count ?? 0);
}

/**
 * 分页查询并返回 total/hasMore。
 * @returns page.source 恒为 `drizzle`
 */
export async function listLogsPageFromDrizzle(query: RequestLogQuery = {}) {
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const offset = Math.max(query.offset ?? 0, 0);
  const [logs, total] = await Promise.all([
    listLogsFromDrizzle({ ...query, limit, offset }),
    countLogsFromDrizzle(query),
  ]);
  return {
    logs,
    page: {
      limit,
      offset,
      returned: logs.length,
      hasMore: offset + logs.length < total,
      total,
      source: 'drizzle' as const,
    },
  };
}

