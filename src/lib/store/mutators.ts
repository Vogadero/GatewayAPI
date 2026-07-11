import { nanoid } from 'nanoid';
import type {
  ClientCredential,
  ClientCredentialInput,
  ClientCredentialSummary,
  GatewaySettings,
  GatewayState,
  ModelAlias,
  ModelAliasInput,
  ModelCost,
  ModelCostInput,
  Provider,
  ProviderInput,
  ProviderModelCache,
  Tenant,
  TenantInput,
} from '../types';
import { hashClientId } from '../security';
import { normalizeProviderBaseUrl, nowIso } from '../utils';
import { resolveMaxLogs } from './defaults';

/**
 * 纯状态变更函数：不读写磁盘，由 JsonStore.mutateState 串行提交。
 */

export function sanitizeModelPrefixes(prefixes?: string[]) {
  return [...new Set((prefixes ?? []).map((prefix) => prefix.trim()).filter(Boolean))];
}

function normalizeProviderInput<T extends Partial<ProviderInput>>(input: T): T {
  if (input.baseUrl === undefined) return input;
  return { ...input, baseUrl: normalizeProviderBaseUrl(input.baseUrl) };
}

export function normalizeDefaults(providers: Provider[]) {
  const kinds: Provider['kind'][] = ['anthropic', 'openai-compatible'];
  const updatedAt = nowIso();
  return kinds.reduce<Provider[]>((current, kind) => {
    const scoped = current.filter((provider) => provider.kind === kind);
    const enabled = scoped.filter((provider) => provider.enabled);
    if (enabled.length === 0) {
      return current.map((provider) => (provider.kind === kind && provider.isDefault ? { ...provider, isDefault: false, updatedAt } : provider));
    }
    const defaultId = enabled.find((provider) => provider.isDefault)?.id ?? enabled[0].id;
    return current.map((provider) => {
      if (provider.kind !== kind) return provider;
      const isDefault = provider.id === defaultId;
      return provider.isDefault === isDefault ? provider : { ...provider, isDefault, updatedAt };
    });
  }, providers);
}

export function buildProvider(input: ProviderInput, createdAt: string, enabled: boolean, shouldBeDefault: boolean): Provider {
  const normalizedInput = normalizeProviderInput(input);
  return {
    id: nanoid(10),
    enabled,
    isDefault: shouldBeDefault,
    createdAt,
    updatedAt: createdAt,
    tenantId: normalizedInput.tenantId ?? null,
    ...normalizedInput,
    modelPrefixes: sanitizeModelPrefixes(normalizedInput.modelPrefixes),
  };
}

export function mergeProviderUpdate(existing: Provider, input: Partial<ProviderInput>): Provider {
  const normalizedInput = normalizeProviderInput(input);
  return {
    ...existing,
    ...normalizedInput,
    modelPrefixes: normalizedInput.modelPrefixes === undefined ? existing.modelPrefixes : sanitizeModelPrefixes(normalizedInput.modelPrefixes),
    updatedAt: nowIso(),
  };
}

export function toClientSummary(client: ClientCredential): ClientCredentialSummary {
  const { token, ...safe } = client;
  return {
    ...safe,
    hasToken: Boolean(token),
    tokenPreview: token ? `${token.slice(0, 6)}…${token.slice(-4)}` : '',
  };
}

function normalizeClientToken(token: string) {
  return token.trim();
}

export function applyUpdateSettings(state: GatewayState, input: Partial<GatewaySettings>) {
  state.settings = {
    ...state.settings,
    ...input,
    maxLogs: input.maxLogs === undefined ? state.settings.maxLogs : resolveMaxLogs({ ...state.settings, ...input }),
  };
  state.logs = state.logs.slice(0, resolveMaxLogs(state.settings));
  return state.settings;
}

export function applyCreateAlias(state: GatewayState, input: ModelAliasInput) {
  const createdAt = nowIso();
  const alias: ModelAlias = {
    id: nanoid(10),
    providerId: input.providerId ?? null,
    createdAt,
    updatedAt: createdAt,
    name: input.name,
    targetModel: input.targetModel,
  };
  state.aliases = state.aliases.concat(alias);
  return alias;
}

export function applyUpdateAlias(state: GatewayState, id: string, input: Partial<ModelAliasInput>) {
  if (!state.aliases.find((alias) => alias.id === id)) return null;
  state.aliases = state.aliases.map((alias) => (alias.id === id ? { ...alias, ...input, updatedAt: nowIso() } : alias));
  return state.aliases.find((alias) => alias.id === id) ?? null;
}

export function applyDeleteAlias(state: GatewayState, id: string) {
  const before = state.aliases.length;
  state.aliases = state.aliases.filter((alias) => alias.id !== id);
  return state.aliases.length !== before;
}

export function applyCreateCost(state: GatewayState, input: ModelCostInput) {
  const createdAt = nowIso();
  const cost: ModelCost = {
    id: nanoid(10),
    createdAt,
    updatedAt: createdAt,
    model: input.model,
    inputPerMillion: input.inputPerMillion,
    outputPerMillion: input.outputPerMillion,
    currency: input.currency,
    monthlyBudget: input.monthlyBudget ?? null,
  };
  state.costs = state.costs.concat(cost);
  return cost;
}

export function applyUpdateCost(state: GatewayState, id: string, input: Partial<ModelCostInput>) {
  if (!state.costs.find((cost) => cost.id === id)) return null;
  state.costs = state.costs.map((cost) => (cost.id === id ? {
    ...cost,
    ...input,
    monthlyBudget: input.monthlyBudget === undefined ? cost.monthlyBudget : input.monthlyBudget,
    updatedAt: nowIso(),
  } : cost));
  return state.costs.find((cost) => cost.id === id) ?? null;
}

export function applyDeleteCost(state: GatewayState, id: string) {
  const before = state.costs.length;
  state.costs = state.costs.filter((cost) => cost.id !== id);
  return state.costs.length !== before;
}

export function applyCreateClient(state: GatewayState, input: ClientCredentialInput) {
  const createdAt = nowIso();
  const token = normalizeClientToken(input.token || `sk-client-${nanoid(24)}`);
  const client: ClientCredential = {
    id: nanoid(10),
    name: input.name.trim(),
    clientId: (input.clientId?.trim() || hashClientId(token)),
    token,
    dailyTokenLimit: input.dailyTokenLimit ?? null,
    enabled: input.enabled ?? true,
    tenantId: input.tenantId ?? null,
    createdAt,
    updatedAt: createdAt,
  };
  state.clients = state.clients.concat(client);
  return { summary: toClientSummary(client), token: client.token };
}

export function applyUpdateClient(state: GatewayState, id: string, input: Partial<ClientCredentialInput>) {
  if (!state.clients.find((client) => client.id === id)) return null;
  state.clients = state.clients.map((client) => {
    if (client.id !== id) return client;
    return {
      ...client,
      name: input.name?.trim() || client.name,
      clientId: input.clientId?.trim() || client.clientId,
      token: input.token ? normalizeClientToken(input.token) : client.token,
      dailyTokenLimit: input.dailyTokenLimit === undefined ? client.dailyTokenLimit : input.dailyTokenLimit,
      enabled: input.enabled === undefined ? client.enabled : input.enabled,
      tenantId: input.tenantId === undefined ? client.tenantId : input.tenantId,
      updatedAt: nowIso(),
    };
  });
  const updated = state.clients.find((client) => client.id === id) ?? null;
  return updated ? toClientSummary(updated) : null;
}

export function applyDeleteClient(state: GatewayState, id: string) {
  const before = state.clients.length;
  state.clients = state.clients.filter((client) => client.id !== id);
  return state.clients.length !== before;
}

export function applyCreateProvider(state: GatewayState, input: ProviderInput) {
  const createdAt = nowIso();
  const enabled = input.enabled ?? true;
  const shouldBeDefault = enabled && !state.providers.some((provider) => provider.kind === input.kind && provider.enabled && provider.isDefault);
  const provider = buildProvider(input, createdAt, enabled, shouldBeDefault);
  state.providers = normalizeDefaults(state.providers.concat(provider));
  return provider;
}

export function applyUpdateProvider(state: GatewayState, id: string, input: Partial<ProviderInput>, envProviderIds: Set<string>) {
  if (envProviderIds.has(id)) return null;
  const existing = state.providers.find((provider) => provider.id === id);
  if (!existing) return null;
  const updated = mergeProviderUpdate(existing, input);
  state.providers = normalizeDefaults(state.providers.map((provider) => (provider.id === id ? updated : provider)));
  return state.providers.find((provider) => provider.id === id) ?? null;
}

export function applyDeleteProvider(state: GatewayState, id: string, envProviderIds: Set<string>) {
  if (envProviderIds.has(id)) return false;
  const before = state.providers.length;
  state.providers = normalizeDefaults(state.providers.filter((provider) => provider.id !== id));
  delete state.modelCaches[id];
  return state.providers.length !== before;
}

export function applySaveModelCache(state: GatewayState, input: ProviderModelCache) {
  state.modelCaches[input.providerId] = {
    providerId: input.providerId,
    checkedAt: input.checkedAt,
    models: [...new Set(input.models.map((model) => model.trim()).filter(Boolean))].sort(),
  };
  return state.modelCaches[input.providerId];
}

export function applyDeleteModelCache(state: GatewayState, providerId: string) {
  const existed = Boolean(state.modelCaches[providerId]);
  delete state.modelCaches[providerId];
  return existed;
}

export function applySetDefaultProvider(state: GatewayState, id: string, envProviderIds: Set<string>) {
  if (envProviderIds.has(id)) return null;
  const target = state.providers.find((provider) => provider.id === id);
  if (!target || !target.enabled) return null;
  const updatedAt = nowIso();
  state.providers = state.providers.map((provider) => {
    if (provider.kind !== target.kind) return provider;
    return {
      ...provider,
      isDefault: provider.id === id,
      updatedAt: provider.id === id ? updatedAt : provider.updatedAt,
    };
  });
  return state.providers.find((provider) => provider.id === id) ?? null;
}

export function applyCreateTenant(state: GatewayState, input: TenantInput) {
  const createdAt = nowIso();
  const tenant: Tenant = {
    id: input.id?.trim() || nanoid(10),
    name: input.name.trim(),
    dailyTokenLimit: input.dailyTokenLimit ?? null,
    enabled: input.enabled ?? true,
    notes: input.notes ?? null,
    createdAt,
    updatedAt: createdAt,
  };
  state.tenants = (state.tenants ?? []).filter((item) => item.id !== tenant.id).concat(tenant);
  return tenant;
}

export function applyUpdateTenant(state: GatewayState, id: string, input: Partial<TenantInput>) {
  const existing = (state.tenants ?? []).find((tenant) => tenant.id === id);
  if (!existing) return null;
  const updated: Tenant = {
    ...existing,
    name: input.name?.trim() || existing.name,
    dailyTokenLimit: input.dailyTokenLimit === undefined ? existing.dailyTokenLimit : input.dailyTokenLimit,
    enabled: input.enabled === undefined ? existing.enabled : input.enabled,
    notes: input.notes === undefined ? existing.notes : input.notes,
    updatedAt: nowIso(),
  };
  state.tenants = (state.tenants ?? []).map((tenant) => (tenant.id === id ? updated : tenant));
  return updated;
}

export function applyDeleteTenant(state: GatewayState, id: string) {
  const before = (state.tenants ?? []).length;
  state.tenants = (state.tenants ?? []).filter((tenant) => tenant.id !== id);
  return (state.tenants ?? []).length !== before;
}
