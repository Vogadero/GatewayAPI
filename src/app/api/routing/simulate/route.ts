import { z } from 'zod';
import { defaultCapabilityForPath, filterCandidatesByCapability, type CapabilityFilterResult, type ProviderCapabilityKey } from '@/lib/capabilities';
import { parseJsonBody, validateAdminAccess } from '@/lib/config';
import { normalizeUpstreamPath, providerKindForPath, providerKindReason } from '@/lib/routing';
import { rankProviderCandidates, type SelectionPath } from '@/lib/provider-selection';
import { store } from '@/lib/store';
import type { Provider, ProviderKind, ProviderSummary } from '@/lib/types';

export const runtime = 'nodejs';

const capabilityModes = ['auto', 'none', 'vision', 'tools', 'embeddings', 'audio', 'images'] as const;

const routeSimulationSchema = z.object({
  endpoint: z.string().min(1),
  model: z.string().trim().nullable().optional(),
  providerId: z.string().trim().nullable().optional(),
  tenantId: z.string().trim().nullable().optional(),
  hasAnthropicVersion: z.boolean().optional(),
  requiredCapability: z.enum(capabilityModes).optional(),
});

type RouteCapabilityMode = typeof capabilityModes[number];
type SelectionBasis = 'provider-override' | 'alias-provider-binding' | 'exact-default-model' | 'longest-prefix' | 'default-fallback' | 'no-model-default' | 'none';
type SummaryByProviderId = Map<string, ProviderSummary>;

function safeProvider(provider: Provider, summaries: SummaryByProviderId) {
  return summaries.get(provider.id) ?? store.toProviderSummary(provider);
}

function capabilitySourceFor(summaries: SummaryByProviderId) {
  return (provider: Provider) => ({
    kind: provider.kind,
    models: summaries.get(provider.id)?.modelCache?.models ?? [],
  });
}

function resolveRequiredCapability(mode: RouteCapabilityMode | undefined, endpoint: string): ProviderCapabilityKey | null {
  if (mode === 'none') return null;
  if (mode && mode !== 'auto') return mode;
  return defaultCapabilityForPath(endpoint);
}

function summarizeCapabilityFilter(filter: CapabilityFilterResult<Provider>, summaries: SummaryByProviderId) {
  return {
    requestedCapability: filter.requiredCapability,
    status: filter.status,
    detail: filter.detail,
    candidates: filter.candidates.map((candidate) => ({
      provider: safeProvider(candidate.item, summaries),
      eligible: candidate.eligible,
      filterReason: candidate.filterReason,
      match: candidate.match,
    })),
    selectedProviderIds: filter.selected.map((candidate) => candidate.item.id),
    rejectedProviderIds: filter.rejected.map((candidate) => candidate.item.id),
  };
}

function capabilityMatchByProviderId(filter: CapabilityFilterResult<Provider>) {
  return new Map(filter.candidates.map((candidate) => [candidate.item.id, candidate]));
}

function pathToBasis(path: SelectionPath, requestedOverride: boolean, aliasBound: boolean): SelectionBasis {
  if (path === 'provider-override') {
    if (requestedOverride) return 'provider-override';
    if (aliasBound) return 'alias-provider-binding';
    return 'provider-override';
  }
  if (path === 'exact-default-model') return 'exact-default-model';
  if (path === 'longest-prefix') return 'longest-prefix';
  if (path === 'no-model-default') return 'no-model-default';
  if (path === 'default-fallback') return 'default-fallback';
  return 'none';
}

function decorateCandidate(
  provider: Provider,
  index: number,
  selected: boolean,
  match: SelectionBasis,
  matchedPrefix: string | null,
  reason: string,
  summaries: SummaryByProviderId,
  filter: CapabilityFilterResult<Provider>,
) {
  const capabilityCandidate = capabilityMatchByProviderId(filter).get(provider.id);
  return {
    provider: safeProvider(provider, summaries),
    rank: index + 1,
    selected,
    match,
    matchedPrefix,
    reason,
    capabilityMatch: capabilityCandidate?.match ?? null,
    capabilityEligible: capabilityCandidate?.eligible ?? true,
    capabilityFilterReason: capabilityCandidate?.filterReason ?? '未要求能力筛选',
  };
}

/**
 * 只读模拟 Provider 选择；复用 rankProviderCandidates，不推进 round-robin 游标。
 */
function simulateProviderSelection(
  providers: Provider[],
  summaries: SummaryByProviderId,
  modelCaches: Record<string, { providerId: string; models: string[]; checkedAt: string }>,
  settings: { routingStrategy: 'priority' | 'round-robin' },
  options: { kind?: ProviderKind; model: string | null; providerId?: string | null; basis: SelectionBasis; requiredCapability?: ProviderCapabilityKey | null; tenantId?: string | null },
) {
  const warnings: string[] = [];
  const sourceFor = capabilitySourceFor(summaries);
  const ranked = rankProviderCandidates(providers, modelCaches, settings, {
    kind: options.kind,
    model: options.model,
    providerId: options.providerId,
    requiredCapability: options.requiredCapability,
    tenantId: options.tenantId,
  });

  const scopedForCapability = providers.filter((provider) => provider.enabled && (!options.kind || provider.kind === options.kind));
  const capabilityFilter = options.providerId
    ? filterCandidatesByCapability(
      scopedForCapability.filter((provider) => provider.id === options.providerId),
      options.requiredCapability,
      sourceFor,
    )
    : filterCandidatesByCapability(scopedForCapability, options.requiredCapability, sourceFor);

  if (options.providerId) {
    const target = providers.find((provider) => provider.id === options.providerId);
    if (!target) {
      return { hitProvider: null, basis: 'none' as const, basisDetail: '指定 Provider 不存在', candidates: [], capabilityFilter, warnings: ['指定 providerId 后不会 fallback 到默认 Provider。'] };
    }
    if (!target.enabled) {
      return { hitProvider: null, basis: 'none' as const, basisDetail: '指定 Provider 已停用', candidates: [], capabilityFilter, warnings: ['指定 providerId 后不会 fallback 到默认 Provider。'] };
    }
    if (options.kind && target.kind !== options.kind) {
      return { hitProvider: null, basis: 'none' as const, basisDetail: `指定 Provider 类型 ${target.kind} 与 endpoint 需要的 ${options.kind} 不匹配`, candidates: [], capabilityFilter, warnings: ['指定 providerId 后不会 fallback 到默认 Provider。'] };
    }
  }

  if (ranked.candidates.length === 0) {
    return {
      hitProvider: null,
      basis: 'none' as const,
      basisDetail: ranked.detail || capabilityFilter.detail,
      candidates: [],
      capabilityFilter,
      warnings: warnings.concat(capabilityFilter.warnings),
    };
  }

  const basis = pathToBasis(ranked.path, options.basis === 'provider-override', options.basis === 'alias-provider-binding');
  return {
    hitProvider: safeProvider(ranked.candidates[0], summaries),
    basis,
    basisDetail: ranked.detail,
    candidates: ranked.candidates.map((provider, index) => decorateCandidate(
      provider,
      index,
      index === 0,
      basis,
      index === 0 ? ranked.matchedPrefix : null,
      ranked.detail,
      summaries,
      capabilityFilter,
    )),
    capabilityFilter,
    warnings: warnings.concat(capabilityFilter.warnings, ranked.needsRoundRobin ? ['真实请求在 round-robin 下会推进游标；本模拟不推进。'] : []),
  };
}

export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = routeSimulationSchema.safeParse(body.data);
  if (!parsed.success) return Response.json({ error: parsed.error.flatten() }, { status: 400 });

  const endpoint = normalizeUpstreamPath(parsed.data.endpoint);
  const hasAnthropicVersion = parsed.data.hasAnthropicVersion ?? false;
  const capabilityMode = parsed.data.requiredCapability ?? 'auto';
  const requiredCapability = resolveRequiredCapability(capabilityMode, endpoint);
  const providerKind = providerKindForPath(endpoint, hasAnthropicVersion);
  const tenantId = parsed.data.tenantId?.trim() || null;
  const [providers, providerSummaries, aliases, settings] = await Promise.all([
    store.listProviders(),
    store.listProviderSummaries(tenantId),
    store.listAliases(),
    store.getSettings(),
  ]);
  const summaryByProviderId = new Map(providerSummaries.map((provider) => [provider.id, provider]));
  const modelCaches = Object.fromEntries(
    providerSummaries
      .filter((provider) => provider.modelCache)
      .map((provider) => [provider.id, provider.modelCache!]),
  );
  const requestedModel = parsed.data.model?.trim() || null;
  const alias = requestedModel ? aliases.find((item) => item.name === requestedModel) ?? null : null;
  const upstreamModel = alias?.targetModel ?? requestedModel;
  const effectiveProviderId = parsed.data.providerId || alias?.providerId || null;
  const basis: SelectionBasis = parsed.data.providerId ? 'provider-override' : alias?.providerId ? 'alias-provider-binding' : 'none';
  const selection = simulateProviderSelection(providers, summaryByProviderId, modelCaches, settings, {
    kind: providerKind,
    model: upstreamModel,
    providerId: effectiveProviderId,
    basis,
    requiredCapability,
    tenantId,
  });

  return Response.json({
    input: {
      endpoint: parsed.data.endpoint,
      model: requestedModel,
      providerId: parsed.data.providerId ?? null,
      tenantId,
      hasAnthropicVersion,
      requiredCapability: capabilityMode,
    },
    route: {
      upstreamPath: endpoint,
      providerKind,
      providerKindReason: providerKindReason(endpoint, providerKind),
    },
    alias: {
      requestedModel,
      upstreamModel,
      providerId: alias?.providerId ?? null,
      hit: Boolean(alias),
    },
    selection: {
      hitProvider: selection.hitProvider,
      basis: selection.basis,
      basisDetail: selection.basisDetail,
      upstreamModel,
    },
    candidates: selection.candidates,
    capability: summarizeCapabilityFilter(selection.capabilityFilter, summaryByProviderId),
    settings: {
      routingStrategy: settings.routingStrategy,
    },
    warnings: selection.warnings,
  });
}

