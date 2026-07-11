import type { ProviderKind } from './types';

export type BadgeTone = 'neutral' | 'green' | 'amber' | 'red' | 'blue';
export type ProviderCapabilityKey = 'vision' | 'tools' | 'embeddings' | 'audio' | 'images';
export type CapabilityMatchStatus = 'not-required' | 'supported' | 'missing' | 'unknown';

export type ProviderCapability = {
  key: ProviderCapabilityKey;
  label: string;
  tone: BadgeTone;
  evidence: string[];
};

export type CapabilityMatch = {
  requiredCapability: ProviderCapabilityKey | null;
  status: CapabilityMatchStatus;
  capabilities: ProviderCapability[];
  evidence: string[];
  detail: string;
};

export type CapabilityFilterCandidate<T> = {
  item: T;
  match: CapabilityMatch;
  eligible: boolean;
  filterReason: string;
};

export type CapabilityFilterResult<T> = {
  requiredCapability: ProviderCapabilityKey | null;
  status: CapabilityMatchStatus;
  candidates: CapabilityFilterCandidate<T>[];
  selected: CapabilityFilterCandidate<T>[];
  rejected: CapabilityFilterCandidate<T>[];
  detail: string;
  warnings: string[];
};

const capabilityLabels: Record<ProviderCapabilityKey, string> = {
  vision: 'vision',
  tools: 'tools',
  embeddings: 'embeddings',
  audio: 'audio',
  images: 'images',
};

/**
 * 去空白、去重并排序。
 * @param values 原始字符串列表
 */
export function uniqueSorted(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort();
}

/** 能力键展示标签。 */
export function capabilityLabel(key: ProviderCapabilityKey) {
  return capabilityLabels[key];
}

/**
 * 从 /models 缓存中推断 Provider 能力标签。缓存证据用于 Dashboard 展示和能力路由预筛选，但仍不能证明上游必然支持某个请求形态。
 */
export function inferProviderCapabilities(kind: ProviderKind, models: string[]): ProviderCapability[] {
  if (models.length === 0) return [];

  const normalizedModels = uniqueSorted(models).map((model) => model.toLowerCase());
  const evidenceFor = (patterns: RegExp[]) => uniqueSorted(models.filter((model) => patterns.some((pattern) => pattern.test(model.toLowerCase())))).slice(0, 3);
  const capabilities: ProviderCapability[] = [];

  const visionEvidence = evidenceFor([/vision/, /\bvl\b/, /gpt-4o/, /gpt-4\.1/, /claude-3/, /claude-opus/, /claude-sonnet/, /gemini.*vision/, /llava/, /qwen.*vl/]);
  if (visionEvidence.length > 0 || kind === 'anthropic') {
    capabilities.push({ key: 'vision', label: capabilityLabels.vision, tone: 'blue', evidence: visionEvidence.length ? visionEvidence : ['Anthropic messages API 通常支持多模态内容块'] });
  }

  const toolsEvidence = evidenceFor([/claude/, /gpt-4/, /gpt-4o/, /gpt-4\.1/, /\bo[134]\b/, /\bo\d+/, /tool/, /function/, /gemini/]);
  if (toolsEvidence.length > 0 || kind === 'anthropic') {
    capabilities.push({ key: 'tools', label: capabilityLabels.tools, tone: 'green', evidence: toolsEvidence.length ? toolsEvidence : ['Anthropic messages API 支持 tool use'] });
  }

  const embeddingEvidence = evidenceFor([/embed/, /embedding/, /text-embedding/, /bge/, /e5-/]);
  if (embeddingEvidence.length > 0 || normalizedModels.some((model) => model.includes('embedding'))) {
    capabilities.push({ key: 'embeddings', label: capabilityLabels.embeddings, tone: 'amber', evidence: embeddingEvidence });
  }

  const audioEvidence = evidenceFor([/audio/, /transcrib/, /whisper/, /tts/, /speech/, /realtime/]);
  if (audioEvidence.length > 0) {
    capabilities.push({ key: 'audio', label: capabilityLabels.audio, tone: 'neutral', evidence: audioEvidence });
  }

  const imagesEvidence = evidenceFor([/dall-e/, /gpt-image/, /imagen/, /flux/, /stable-diffusion/, /sdxl/, /image-gen/, /midjourney/, /grok-image/]);
  if (imagesEvidence.length > 0) {
    capabilities.push({ key: 'images', label: capabilityLabels.images, tone: 'blue', evidence: imagesEvidence });
  }

  return capabilities;
}

export function capabilitySummary(capabilities: ProviderCapability[]) {
  if (capabilities.length === 0) return '未从模型缓存推断出能力标签';
  return capabilities.map((capability) => {
    const evidence = capability.evidence.length ? `（${capability.evidence.join(', ')}）` : '';
    return `${capability.label}${evidence}`;
  }).join(' / ');
}

export function defaultCapabilityForPath(upstreamPath: string): ProviderCapabilityKey | null {
  if (upstreamPath === '/v1/embeddings' || upstreamPath.startsWith('/v1/embeddings/')) return 'embeddings';
  if (upstreamPath.startsWith('/v1/audio/')) return 'audio';
  if (upstreamPath.startsWith('/v1/images/')) return 'images';
  return null;
}

export function matchProviderCapability(kind: ProviderKind, models: string[], requiredCapability?: ProviderCapabilityKey | null): CapabilityMatch {
  const capabilities = inferProviderCapabilities(kind, models);

  if (!requiredCapability) {
    return {
      requiredCapability: null,
      status: 'not-required',
      capabilities,
      evidence: [],
      detail: '未要求能力筛选。',
    };
  }

  if (models.length === 0) {
    return {
      requiredCapability,
      status: 'unknown',
      capabilities,
      evidence: [],
      detail: `尚无 /models 缓存，无法确认是否支持 ${capabilityLabel(requiredCapability)}。`,
    };
  }

  const capability = capabilities.find((item) => item.key === requiredCapability);
  if (capability) {
    const evidence = capability.evidence.length ? `证据：${capability.evidence.join('、')}` : '由 Provider 类型推断。';
    return {
      requiredCapability,
      status: 'supported',
      capabilities,
      evidence: capability.evidence,
      detail: `已从 /models 缓存推断支持 ${capability.label}；${evidence}`,
    };
  }

  return {
    requiredCapability,
    status: 'missing',
    capabilities,
    evidence: [],
    detail: `未从 /models 缓存推断支持 ${capabilityLabel(requiredCapability)}。`,
  };
}

/**
 * 对候选 Provider 应用能力筛选：有明确支持者时只保留支持者；没有明确支持者时保留未知缓存者，避免新 Provider 因未刷新 /models 被误杀。
 */
export function filterCandidatesByCapability<T>(
  items: T[],
  requiredCapability: ProviderCapabilityKey | null | undefined,
  sourceFor: (item: T) => { kind: ProviderKind; models: string[] },
): CapabilityFilterResult<T> {
  const required = requiredCapability ?? null;
  const candidates = items.map((item) => {
    const source = sourceFor(item);
    return {
      item,
      match: matchProviderCapability(source.kind, source.models, required),
      eligible: true,
      filterReason: required ? '待筛选' : '未要求能力筛选',
    };
  });

  if (!required) {
    return {
      requiredCapability: null,
      status: 'not-required',
      candidates,
      selected: candidates,
      rejected: [],
      detail: '未要求能力筛选。',
      warnings: [],
    };
  }

  const label = capabilityLabel(required);
  const supported = candidates.filter((candidate) => candidate.match.status === 'supported');
  if (supported.length > 0) {
    const decorated = candidates.map((candidate) => ({
      ...candidate,
      eligible: candidate.match.status === 'supported',
      filterReason: candidate.match.status === 'supported'
        ? `保留：支持 ${label}`
        : `过滤：${candidate.match.detail}`,
    }));
    const selected = decorated.filter((candidate) => candidate.eligible);
    const rejected = decorated.filter((candidate) => !candidate.eligible);
    return {
      requiredCapability: required,
      status: 'supported',
      candidates: decorated,
      selected,
      rejected,
      detail: `已筛选出 ${selected.length} 个支持 ${label} 的候选 Provider。`,
      warnings: rejected.length ? [`已排除 ${rejected.length} 个缺少 ${label} 明确证据的候选 Provider。`] : [],
    };
  }

  const unknown = candidates.filter((candidate) => candidate.match.status === 'unknown');
  if (unknown.length > 0) {
    const decorated = candidates.map((candidate) => ({
      ...candidate,
      eligible: candidate.match.status === 'unknown',
      filterReason: candidate.match.status === 'unknown'
        ? `暂保留：缺少 /models 缓存，${label} 能力未知`
        : `过滤：${candidate.match.detail}`,
    }));
    const selected = decorated.filter((candidate) => candidate.eligible);
    const rejected = decorated.filter((candidate) => !candidate.eligible);
    return {
      requiredCapability: required,
      status: 'unknown',
      candidates: decorated,
      selected,
      rejected,
      detail: `没有候选 Provider 明确支持 ${label}；暂保留 ${selected.length} 个无 /models 缓存的候选。`,
      warnings: [`缺少 ${label} 明确证据，建议先刷新 Provider 的 /models 缓存。`],
    };
  }

  const decorated = candidates.map((candidate) => ({
    ...candidate,
    eligible: false,
    filterReason: `过滤：${candidate.match.detail}`,
  }));
  return {
    requiredCapability: required,
    status: 'missing',
    candidates: decorated,
    selected: [],
    rejected: decorated,
    detail: items.length === 0
      ? `没有候选 Provider 可检查 ${label} 能力。`
      : `候选 Provider 均缺少 ${label} 能力证据。`,
    warnings: items.length === 0 ? [] : [`没有候选 Provider 具备 ${label} 能力证据。`],
  };
}
