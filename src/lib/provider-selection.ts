import { filterCandidatesByCapability, type ProviderCapabilityKey } from './capabilities';
import type { GatewaySettings, GatewayState, Provider, ProviderKind } from './types';

export type ProviderSelectOptions = {
  kind?: ProviderKind;
  model?: string | null;
  providerId?: string | null;
  requiredCapability?: ProviderCapabilityKey | null;
  tenantId?: string | null;
};

export type SelectionPath =
  | 'provider-override'
  | 'exact-default-model'
  | 'longest-prefix'
  | 'default-fallback'
  | 'no-model-default'
  | 'none';

export type RankedSelection = {
  candidates: Provider[];
  path: SelectionPath;
  rrScope: string;
  needsRoundRobin: boolean;
  matchedPrefix: string | null;
  detail: string;
};

function sanitizeModelPrefixes(prefixes?: string[]) {
  // Set 去重 + filter 空串，避免前缀表膨胀
  return [...new Set((prefixes ?? []).map((prefix) => prefix.trim()).filter(Boolean))];
}

/** 默认模型精确匹配。 */
export function modelMatchesProvider(requestModel: string, provider: Provider) {
  return requestModel === provider.defaultModel;
}

/**
 * 在 Provider 配置的 modelPrefixes 中取最长命中前缀。
 * @returns 最长前缀或 null
 */
export function longestMatchingPrefix(requestModel: string, provider: Provider) {
  return sanitizeModelPrefixes(provider.modelPrefixes)
    .filter((prefix) => requestModel.startsWith(prefix))
    .sort((left, right) => right.length - left.length)[0] ?? null;
}

/**
 * 轻量多租户过滤：同 tenant 优先可见；未指定 tenant 时返回全部。
 * 全局 Provider（tenantId 为空）始终作为共享候选。
 * @param providers 全量列表
 * @param tenantId 请求租户；null/undefined 表示不过滤
 */
export function filterProvidersByTenant(providers: Provider[], tenantId?: string | null) {
  if (!tenantId) return providers;
  return providers.filter((provider) => provider.tenantId === tenantId || provider.tenantId == null);
}

/**
 * 纯函数：从给定 Provider 列表与模型缓存中选出候选，不推进 round-robin。
 * store 热路径与路由模拟器共用，避免双实现漂移。
 *
 * @param providers 含密钥的 Provider 列表
 * @param modelCaches providerId -> /models 缓存
 * @param settings 仅读取 routingStrategy
 * @param options 模型/能力/租户筛选
 * @returns 有序候选与选择路径元数据
 */
export function rankProviderCandidates(
  providers: Provider[],
  modelCaches: GatewayState['modelCaches'],
  settings: Pick<GatewaySettings, 'routingStrategy'>,
  options: ProviderSelectOptions,
): RankedSelection {
  const sourceFor = (provider: Provider) => ({ kind: provider.kind, models: modelCaches[provider.id]?.models ?? [] });
  const tenantScoped = filterProvidersByTenant(providers, options.tenantId);

  if (options.providerId) {
    const provider = tenantScoped.find((item) => item.id === options.providerId && item.enabled);
    if (!provider || (options.kind && provider.kind !== options.kind)) {
      return {
        candidates: [],
        path: 'none',
        rrScope: '',
        needsRoundRobin: false,
        matchedPrefix: null,
        detail: '指定 Provider 不可用',
      };
    }
    // 显式指定时仍过能力筛选，但不 fallback 到其他 Provider
    const filtered = filterCandidatesByCapability([provider], options.requiredCapability, sourceFor).selected.map((item) => item.item);
    return {
      candidates: filtered,
      path: filtered.length ? 'provider-override' : 'none',
      rrScope: '',
      needsRoundRobin: false,
      matchedPrefix: null,
      detail: filtered.length ? '指定 Provider 命中' : '指定 Provider 不满足能力筛选',
    };
  }

  const scoped = tenantScoped.filter((provider) => provider.enabled && (!options.kind || provider.kind === options.kind));
  const sorted = [...scoped].sort((left, right) => {
    // 同租户优先于全局 Provider
    const tenantRank = Number(right.tenantId === options.tenantId) - Number(left.tenantId === options.tenantId);
    if (tenantRank !== 0) return tenantRank;
    return Number(right.isDefault) - Number(left.isDefault);
  });
  const capabilityFiltered = filterCandidatesByCapability(sorted, options.requiredCapability, sourceFor).selected.map((item) => item.item);
  const baseScope = `${options.kind ?? 'any'}:${options.model ?? '*'}:${options.requiredCapability ?? 'any-capability'}:${options.tenantId ?? 'global'}`;

  if (capabilityFiltered.length === 0) {
    return {
      candidates: [],
      path: 'none',
      rrScope: baseScope,
      needsRoundRobin: false,
      matchedPrefix: null,
      detail: '没有可用 Provider 候选',
    };
  }

  if (!options.model) {
    return {
      candidates: capabilityFiltered,
      path: 'no-model-default',
      rrScope: baseScope,
      needsRoundRobin: capabilityFiltered.length > 1 && settings.routingStrategy === 'round-robin',
      matchedPrefix: null,
      detail: '请求未提供模型，按默认 Provider 顺序选择',
    };
  }

  const exactMatches = capabilityFiltered.filter((provider) => modelMatchesProvider(options.model!, provider));
  if (exactMatches.length > 0) {
    return {
      candidates: exactMatches,
      path: 'exact-default-model',
      rrScope: `exact:${baseScope}`,
      needsRoundRobin: exactMatches.length > 1 && settings.routingStrategy === 'round-robin',
      matchedPrefix: null,
      detail: `请求模型精确匹配 Provider 默认模型 ${options.model}`,
    };
  }

  const prefixMatches = capabilityFiltered
    .map((provider) => ({ provider, prefix: longestMatchingPrefix(options.model!, provider) }))
    .filter((match): match is { provider: Provider; prefix: string } => Boolean(match.prefix))
    .sort((left, right) => right.prefix.length - left.prefix.length || Number(right.provider.isDefault) - Number(left.provider.isDefault));

  if (prefixMatches.length > 0) {
    return {
      candidates: prefixMatches.map((match) => match.provider),
      path: 'longest-prefix',
      rrScope: `prefix:${baseScope}`,
      needsRoundRobin: prefixMatches.length > 1 && settings.routingStrategy === 'round-robin',
      matchedPrefix: prefixMatches[0].prefix,
      detail: `请求模型命中最长前缀 ${prefixMatches[0].prefix}`,
    };
  }

  return {
    candidates: capabilityFiltered,
    path: 'default-fallback',
    rrScope: baseScope,
    needsRoundRobin: capabilityFiltered.length > 1 && settings.routingStrategy === 'round-robin',
    matchedPrefix: null,
    detail: '未命中默认模型或模型前缀，回退到默认 Provider 顺序',
  };
}

