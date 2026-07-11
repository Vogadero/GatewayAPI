import type { ProviderKind } from './types';

const openAiCompatiblePaths = new Set([
  '/v1/chat/completions',
  '/v1/completions',
  '/v1/responses',
  '/v1/embeddings',
  '/v1/models',
  '/v1/audio/speech',
  '/v1/audio/transcriptions',
  '/v1/audio/translations',
  '/v1/images/generations',
]);

const ambiguousProviderPaths = new Set(['/v1/models']);

/**
 * 规范化 endpoint 为以 `/v1` 开头的路径。
 * @param endpoint 用户输入或请求 path
 */
export function normalizeUpstreamPath(endpoint: string) {
  const trimmed = endpoint.trim();
  if (!trimmed) return '/v1/messages';
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withSlash.startsWith('/v1/') || withSlash === '/v1' ? withSlash : `/v1${withSlash}`;
}

/**
 * 与真实 /v1 catch-all route 共用的协议判断，避免 Dashboard 模拟结果和代理转发结果漂移。
 */
export function providerKindForPath(upstreamPath: string, hasAnthropicVersion = false): ProviderKind | undefined {
  if (upstreamPath === '/v1/messages' || upstreamPath.startsWith('/v1/messages/')) return 'anthropic';
  if (ambiguousProviderPaths.has(upstreamPath)) return hasAnthropicVersion ? 'anthropic' : 'openai-compatible';
  if (upstreamPath.startsWith('/v1/files') || upstreamPath.startsWith('/v1/batches')) return hasAnthropicVersion ? 'anthropic' : 'openai-compatible';
  if (openAiCompatiblePaths.has(upstreamPath)) return 'openai-compatible';
  return undefined;
}

/**
 * 人类可读的协议选择原因，供模拟器展示。
 * @param upstreamPath 规范化后路径
 * @param kind 已判定的 Provider 类型
 */
export function providerKindReason(upstreamPath: string, kind?: ProviderKind) {
  if (upstreamPath === '/v1/messages' || upstreamPath.startsWith('/v1/messages/')) return '/v1/messages 使用 Anthropic Provider';
  if (upstreamPath === '/v1/models') return kind === 'anthropic' ? '/v1/models 带 anthropic-version，按 Anthropic 协议路由' : '/v1/models 未带 anthropic-version，按 OpenAI-compatible 协议路由';
  if (upstreamPath.startsWith('/v1/files') || upstreamPath.startsWith('/v1/batches')) return kind === 'anthropic' ? 'Files/Batches 带 anthropic-version，按 Anthropic 协议路由' : 'Files/Batches 未带 anthropic-version，按 OpenAI-compatible 协议路由';
  if (kind === 'openai-compatible') return `${upstreamPath} 是 OpenAI-compatible 路径`;
  return '未知 /v1 路径，将在所有启用 Provider 中选择';
}
