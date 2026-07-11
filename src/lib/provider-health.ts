import type { Provider, ProviderHealthResult } from './types';
import { isEncryptedSecret } from './security';
import { compactError, joinUrl } from './utils';

const providerHealthTimeoutMs = 10_000;

type ProviderHealthMode = 'inference' | 'models';

interface HealthRequestSpec {
  path: string;
  method: 'GET' | 'POST';
  headers: Headers;
  body?: string;
}

/**
 * 探测 Provider 可用性：默认走最小推理链路，也可走 /models 只读检查。
 * 推理检查能验证默认模型和核心生成接口；/models 适合不希望消耗 token 或 Provider 不支持最小生成的场景。
 */
export async function checkProviderHealth(provider: Provider, mode: ProviderHealthMode = 'inference'): Promise<ProviderHealthResult> {
  const startedAt = performance.now();
  if (isEncryptedSecret(provider.apiKey)) {
    // enc:v1 仍存在说明本地解密失败，直接提示配置问题，避免把密文上送到 Provider。
    return {
      ok: false,
      providerId: provider.id,
      providerName: provider.name,
      kind: provider.kind,
      status: null,
      latencyMs: 0,
      message: 'Provider API key decrypt failed. Check GATEWAY_KEY_ENCRYPTION_SECRET or re-save this Provider key.',
      checkedAt: new Date().toISOString(),
      checkMode: mode,
      path: mode === 'models' ? '/v1/models' : provider.kind === 'anthropic' ? '/v1/messages' : '/v1/chat/completions',
      method: mode === 'models' ? 'GET' : 'POST',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), providerHealthTimeoutMs);
  const spec = buildHealthRequestSpec(provider, mode);

  try {
    const response = await fetch(joinUrl(provider.baseUrl, spec.path), {
      method: spec.method,
      headers: spec.headers,
      body: spec.body,
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - startedAt);
    const body = await readHealthBody(response, mode);

    return {
      ok: response.ok,
      providerId: provider.id,
      providerName: provider.name,
      kind: provider.kind,
      status: response.status,
      latencyMs,
      message: response.ok ? `Provider ${mode === 'models' ? `/models health check passed${body.models.length ? ` · ${body.models.length} models` : ''}` : 'inference health check passed'}` : body.compact || response.statusText,
      checkedAt: new Date().toISOString(),
      checkMode: mode,
      path: spec.path,
      method: spec.method,
      models: body.models,
    };
  } catch (error) {
    return {
      ok: false,
      providerId: provider.id,
      providerName: provider.name,
      kind: provider.kind,
      status: null,
      latencyMs: Math.round(performance.now() - startedAt),
      message: compactError(error),
      checkedAt: new Date().toISOString(),
      checkMode: mode,
      path: spec.path,
      method: spec.method,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildHealthRequestSpec(provider: Provider, mode: ProviderHealthMode): HealthRequestSpec {
  const headers = buildHealthHeaders(provider, mode);

  if (mode === 'models') {
    // /models 是只读检查，不消耗生成 token；Anthropic 与 OpenAI-compatible 均使用 GET。
    return { path: '/v1/models', method: 'GET', headers };
  }

  const path = provider.kind === 'anthropic' ? '/v1/messages' : '/v1/chat/completions';
  return { path, method: 'POST', headers, body: JSON.stringify(buildHealthBody(provider)) };
}

function buildHealthBody(provider: Provider) {
  if (provider.kind === 'anthropic') {
    return {
      model: provider.defaultModel,
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    };
  }

  return {
    model: provider.defaultModel,
    max_tokens: 1,
    stream: false,
    messages: [{ role: 'user', content: 'ping' }],
  };
}

function buildHealthHeaders(provider: Provider, mode: ProviderHealthMode) {
  const headers = new Headers({ accept: 'application/json' });
  if (mode === 'inference') headers.set('content-type', 'application/json');

  // Provider Key 只用于健康检查的上游请求，不经过本地代理 token。
  if (provider.kind === 'anthropic') {
    headers.set('x-api-key', provider.apiKey);
    headers.set('anthropic-version', '2023-06-01');
  } else {
    headers.set('authorization', `Bearer ${provider.apiKey}`);
  }

  return headers;
}

function extractModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as { data?: unknown; models?: unknown };
  const list = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  return [...new Set(list.flatMap((item) => {
    if (typeof item === 'string') return [item];
    if (item && typeof item === 'object') {
      const id = (item as { id?: unknown; name?: unknown; model?: unknown }).id
        ?? (item as { id?: unknown; name?: unknown; model?: unknown }).name
        ?? (item as { id?: unknown; name?: unknown; model?: unknown }).model;
      return typeof id === 'string' ? [id] : [];
    }
    return [];
  }).map((model) => model.trim()).filter(Boolean))].sort();
}

async function readHealthBody(response: Response, mode: ProviderHealthMode) {
  try {
    const text = await response.text();
    if (mode !== 'models' || !response.ok) return { compact: text.slice(0, 500), models: [] };
    try {
      return { compact: text.slice(0, 500), models: extractModelIds(JSON.parse(text) as unknown) };
    } catch {
      return { compact: text.slice(0, 500), models: [] };
    }
  } catch {
    return { compact: '', models: [] };
  }
}
