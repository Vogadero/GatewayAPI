import type {
  ClientCredential,
  ClientCredentialInput,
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

/**
 * 配置域变更接口：Provider / Alias / Cost / Client / Tenant / Settings / ModelCache。
 * 实际持久化仍由 JsonStore.mutateState 统一串行化，避免并发写冲突。
 *
 * @remarks 此类型用于文档与后续拆分边界；运行时实现在 `store.ts`。
 */
export type ConfigMutators = {
  createProvider(input: ProviderInput): Promise<Provider>;
  updateProvider(id: string, input: Partial<ProviderInput>): Promise<Provider | null>;
  deleteProvider(id: string): Promise<boolean>;
  setDefaultProvider(id: string): Promise<Provider | null>;
  createAlias(input: ModelAliasInput): Promise<ModelAlias>;
  updateAlias(id: string, input: Partial<ModelAliasInput>): Promise<ModelAlias | null>;
  deleteAlias(id: string): Promise<boolean>;
  createCost(input: ModelCostInput): Promise<ModelCost>;
  updateCost(id: string, input: Partial<ModelCostInput>): Promise<ModelCost | null>;
  deleteCost(id: string): Promise<boolean>;
  createClient(input: ClientCredentialInput): Promise<{ summary: Omit<ClientCredential, 'token'> & { hasToken: boolean; tokenPreview: string }; token: string }>;
  updateClient(id: string, input: Partial<ClientCredentialInput>): Promise<(Omit<ClientCredential, 'token'> & { hasToken: boolean; tokenPreview: string }) | null>;
  deleteClient(id: string): Promise<boolean>;
  updateSettings(input: Partial<GatewaySettings>): Promise<GatewaySettings>;
  saveProviderModelCache(input: ProviderModelCache): Promise<ProviderModelCache>;
  deleteProviderModelCache(providerId: string): Promise<boolean>;
  createTenant(input: TenantInput): Promise<Tenant>;
  updateTenant(id: string, input: Partial<TenantInput>): Promise<Tenant | null>;
  deleteTenant(id: string): Promise<boolean>;
};

/** 配置域方法名集合，O(1) 查找用 Set。 */
const configMutationKeys = new Set([
  'createProvider', 'updateProvider', 'deleteProvider', 'setDefaultProvider',
  'createAlias', 'updateAlias', 'deleteAlias',
  'createCost', 'updateCost', 'deleteCost',
  'createClient', 'updateClient', 'deleteClient',
  'updateSettings', 'saveProviderModelCache', 'deleteProviderModelCache',
  'createTenant', 'updateTenant', 'deleteTenant',
]);

/**
 * 判断方法名是否属于配置域写操作（相对 runtimeOnly 日志写）。
 * @param key 方法名
 */
export function isConfigMutationKey(key: string) {
  return configMutationKeys.has(key);
}

/** 配置切片：不含 logs / 日用量 / roundRobin。 */
export type ConfigSlice = Pick<GatewayState, 'providers' | 'aliases' | 'costs' | 'clients' | 'tenants' | 'settings' | 'modelCaches'>;
