import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const providers = sqliteTable('providers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKey: text('api_key').notNull(),
  defaultModel: text('default_model').notNull(),
  modelPrefixes: text('model_prefixes').notNull().default('[]'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  tenantId: text('tenant_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const aliases = sqliteTable('aliases', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  targetModel: text('target_model').notNull(),
  providerId: text('provider_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const costs = sqliteTable('costs', {
  id: text('id').primaryKey(),
  model: text('model').notNull(),
  inputPerMillion: real('input_per_million').notNull(),
  outputPerMillion: real('output_per_million').notNull(),
  currency: text('currency').notNull(),
  monthlyBudget: real('monthly_budget'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const clients = sqliteTable('clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  token: text('token').notNull(),
  clientId: text('client_id').notNull(),
  dailyTokenLimit: integer('daily_token_limit'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  tenantId: text('tenant_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const settings = sqliteTable('settings', {
  id: text('id').primaryKey().default('default'),
  payload: text('payload').notNull(),
});

export const modelCaches = sqliteTable('model_caches', {
  providerId: text('provider_id').primaryKey(),
  models: text('models').notNull().default('[]'),
  checkedAt: text('checked_at').notNull(),
});

export const requestLogs = sqliteTable('request_logs', {
  id: text('id').primaryKey(),
  providerId: text('provider_id'),
  providerName: text('provider_name'),
  path: text('path').notNull(),
  method: text('method').notNull(),
  model: text('model'),
  requestedModel: text('requested_model'),
  upstreamModel: text('upstream_model'),
  status: integer('status').notNull(),
  durationMs: integer('duration_ms').notNull(),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  totalTokens: integer('total_tokens'),
  estimatedCost: real('estimated_cost'),
  costCurrency: text('cost_currency'),
  error: text('error'),
  clientId: text('client_id'),
  tenantId: text('tenant_id'),
  createdAt: text('created_at').notNull(),
});

/** 全局日用量；scope=global 或 client:<id> */
export const dailyUsage = sqliteTable('daily_usage', {
  scope: text('scope').notNull(),
  dateKey: text('date_key').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  totalTokens: integer('total_tokens').notNull().default(0),
  requestCount: integer('request_count').notNull().default(0),
});

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  dailyTokenLimit: integer('daily_token_limit'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const auditEvents = sqliteTable('audit_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  detail: text('detail'),
  createdAt: text('created_at').notNull(),
});
