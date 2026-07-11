import type { Provider, RequestLog } from './types';
import { anthropicErrorResponse, clientIdHeader, providerOverrideHeader } from './config';
import { hashClientId, isEncryptedSecret, redactError, redactSensitiveText } from './security';
import { compactError, joinUrl } from './utils';
import { store } from './store';

const hopByHopHeaders = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

const defaultProxyTimeoutMs = 10 * 60 * 1000;

function proxyTimeoutMs() {
  const value = Number(process.env.GATEWAY_PROXY_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : defaultProxyTimeoutMs;
}

export const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'access-control-allow-headers': 'authorization,x-api-key,x-admin-token,x-gateway-provider-id,x-gateway-client-id,anthropic-version,anthropic-beta,content-type',
  'access-control-expose-headers': 'x-gateway-quota-daily-tokens,x-gateway-quota-daily-limit,x-gateway-quota-daily-ratio,x-gateway-quota-warning,x-gateway-client-id,x-gateway-client-quota-daily-tokens,x-gateway-client-quota-daily-limit',
};

export function handleOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export function withCors(response: Response) {
  const headers = new Headers(response.headers);
  Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function cloneForwardHeaders(request: Request, provider: Provider) {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!hopByHopHeaders.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });

  // 关键字段映射：本地令牌只保护本地入口，严禁把本地 token / 管理态 / 浏览器态 header 原样透传到上游。
  headers.delete('authorization');
  headers.delete('x-api-key');
  headers.delete('x-admin-token');
  headers.delete('cookie');
  headers.delete('set-cookie');
  headers.delete(providerOverrideHeader);
  headers.delete(clientIdHeader);

  if (provider.kind === 'anthropic') {
    headers.set('x-api-key', provider.apiKey);
    if (!headers.has('anthropic-version')) {
      headers.set('anthropic-version', '2023-06-01');
    }
  } else {
    headers.set('authorization', `Bearer ${provider.apiKey}`);
    headers.delete('anthropic-version');
    headers.delete('anthropic-beta');
  }

  return headers;
}

function upstreamUrl(request: Request, provider: Provider, upstreamPath: string) {
  const { search } = new URL(request.url);
  return `${joinUrl(provider.baseUrl, upstreamPath)}${search}`;
}

export async function extractModel(request: Request) {
  if (!request.body) return null;
  const copy = request.clone();
  try {
    const json = (await copy.json()) as { model?: unknown };
    return typeof json.model === 'string' ? json.model : null;
  } catch {
    return null;
  }
}

/**
 * 在路由层统一解析模型别名，确保 Provider 选择、body 改写、日志字段使用同一份映射结果。
 */
export async function resolveRequestModel(request: Request, model?: string | null): Promise<ModelResolution> {
  const requestModel = model ?? await extractModel(request);
  const alias = await store.resolveAlias(requestModel);
  return {
    requestedModel: alias.requestedModel,
    upstreamModel: alias.upstreamModel,
    providerId: alias.providerId,
  };
}

type ProxyBody = ReadableStream<Uint8Array> | ArrayBuffer | null | undefined;

export type ModelResolution = {
  requestedModel: string | null;
  upstreamModel: string | null;
  providerId?: string | null;
  clientId?: string | null;
  clientDailyTokenLimit?: number | null;
  tenantId?: string | null;
};

type AnthropicUsagePayload = {
  input_tokens?: unknown;
  output_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  cache_read_input_tokens?: unknown;
  total_tokens?: unknown;
};

type OpenAiUsagePayload = {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
};

type UsageTokens = Pick<RequestLog, 'inputTokens' | 'outputTokens' | 'totalTokens'>;

function numberOrNull(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Anthropic usage 中 input_tokens 只代表未缓存输入；统计配额/成本时把 prompt cache 读写 token 也并入输入侧。
 */
function usageFromAnthropicUsage(usage: AnthropicUsagePayload): UsageTokens {
  const input = numberOrNull(usage.input_tokens);
  const cacheCreation = numberOrNull(usage.cache_creation_input_tokens);
  const cacheRead = numberOrNull(usage.cache_read_input_tokens);
  const output = numberOrNull(usage.output_tokens);
  const total = numberOrNull(usage.total_tokens);
  const inputTokens = [input, cacheCreation, cacheRead].reduce<number | null>((sum, value) => {
    if (value === null) return sum;
    return (sum ?? 0) + value;
  }, null);

  return {
    inputTokens,
    outputTokens: output,
    totalTokens: total ?? (inputTokens !== null || output !== null ? (inputTokens ?? 0) + (output ?? 0) : null),
  };
}

function usageFromOpenAiUsage(usage: OpenAiUsagePayload): UsageTokens {
  const inputTokens = numberOrNull(usage.prompt_tokens);
  const outputTokens = numberOrNull(usage.completion_tokens);
  const totalTokens = numberOrNull(usage.total_tokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens: totalTokens ?? (inputTokens !== null || outputTokens !== null ? (inputTokens ?? 0) + (outputTokens ?? 0) : null),
  };
}

/**
 * 默认仅对上游 5xx fallback；可选启用 429 fallback，由 settings.retryOnRateLimit 控制，避免限流请求默认重复扣费。
 * @param status 上游 HTTP 状态
 * @param retryOnRateLimit 是否允许 429 切换备用 Provider
 */
function shouldRetryProvider(status: number, retryOnRateLimit: boolean) {
  if (status >= 500) return true;
  return retryOnRateLimit && status === 429;
}

/**
 * 构造可重放的请求体：多 Provider 时缓冲为 ArrayBuffer；别名改写时解析 JSON 仅改 model。
 * @param request 入口请求
 * @param providers 候选列表（长度>1 时必须可重放）
 * @param resolution 模型解析结果
 */
async function replayableBody(request: Request, providers: Provider[], resolution?: ModelResolution): Promise<ProxyBody> {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;

  const shouldRewriteModel = Boolean(
    resolution?.requestedModel
    && resolution.upstreamModel
    && resolution.requestedModel !== resolution.upstreamModel,
  );
  const shouldEnsureOpenAiStreamUsage = providers.every((provider) => provider.kind === 'openai-compatible');

  if (!shouldRewriteModel && !shouldEnsureOpenAiStreamUsage) {
    // 单 Provider 可透传 stream；多 Provider 需缓冲以便失败后重试
    return providers.length <= 1 ? request.body : request.arrayBuffer();
  }

  try {
    const payload = await request.clone().json() as { model?: unknown; stream?: unknown; stream_options?: unknown };
    if (shouldRewriteModel && typeof payload.model === 'string') {
      // Alias 映射只改写 JSON body 的 model 字段，其他字段保持透明，避免破坏 tool use / thinking 结构
      payload.model = resolution!.upstreamModel!;
    }
    if (shouldEnsureOpenAiStreamUsage && payload.stream === true) {
      // OpenAI-compatible 流式响应通常需显式请求 include_usage，便于配额与成本统计在流结束后回填
      const streamOptions = typeof payload.stream_options === 'object' && payload.stream_options !== null ? payload.stream_options : {};
      payload.stream_options = { ...streamOptions, include_usage: true };
    }
    return new TextEncoder().encode(JSON.stringify(payload)).buffer;
  } catch {
    return providers.length <= 1 ? request.body : request.arrayBuffer();
  }
}

/** 每次上游尝试克隆 body（ArrayBuffer 需 slice 防止消耗）。 */
function bodyForAttempt(body: ProxyBody) {
  if (!body) return undefined;
  return body instanceof ArrayBuffer ? body.slice(0) : body;
}

function usageFromAnthropicSseLine(line: string): Partial<UsageTokens> | null {
  if (!line.startsWith('data:')) return null;
  const value = line.slice('data:'.length).trim();
  if (!value || value === '[DONE]') return null;

  try {
    const event = JSON.parse(value) as {
      type?: string;
      message?: { usage?: AnthropicUsagePayload };
      usage?: AnthropicUsagePayload;
    };
    const usage = event.message?.usage ?? event.usage;
    if (!usage) return null;

    return usageFromAnthropicUsage(usage);
  } catch {
    return null;
  }
}

function usageFromOpenAiSseLine(line: string): Partial<UsageTokens> | null {
  if (!line.startsWith('data:')) return null;
  const value = line.slice('data:'.length).trim();
  if (!value || value === '[DONE]') return null;

  try {
    const event = JSON.parse(value) as {
      usage?: OpenAiUsagePayload | null;
    };
    const usage = event.usage;
    if (!usage) return null;

    return usageFromOpenAiUsage(usage);
  } catch {
    return null;
  }
}

function mergeUsage(current: UsageTokens, patch: Partial<UsageTokens>): UsageTokens {
  const inputTokens = patch.inputTokens ?? current.inputTokens;
  const outputTokens = patch.outputTokens ?? current.outputTokens;
  const totalTokens = patch.totalTokens
    ?? (typeof inputTokens === 'number' && typeof outputTokens === 'number' ? inputTokens + outputTokens : current.totalTokens);
  return { inputTokens, outputTokens, totalTokens };
}

/**
 * 边转发 SSE 字节边解析 usage，避免为了统计 token 先把流完整读入内存。
 */
function tapSseUsageStream(body: ReadableStream<Uint8Array>, provider: Provider) {
  const decoder = new TextDecoder();
  let buffered = '';
  let usage: UsageTokens = { inputTokens: null, outputTokens: null, totalTokens: null };
  let resolveUsage!: (value: UsageTokens) => void;
  const usageDone = new Promise<UsageTokens>((resolve) => { resolveUsage = resolve; });

  const stream = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const patch = provider.kind === 'anthropic' ? usageFromAnthropicSseLine(line) : usageFromOpenAiSseLine(line);
        if (patch) usage = mergeUsage(usage, patch);
      }
    },
    flush() {
      buffered += decoder.decode();
      if (buffered) {
        const patch = provider.kind === 'anthropic' ? usageFromAnthropicSseLine(buffered) : usageFromOpenAiSseLine(buffered);
        if (patch) usage = mergeUsage(usage, patch);
      }
      resolveUsage(usage);
    },
  }));

  return { stream, usageDone };
}

async function readUsageTokens(response: Response, provider: Provider): Promise<{ usage: UsageTokens; response: Response; usageDone?: Promise<UsageTokens> }> {
  const empty = { inputTokens: null, outputTokens: null, totalTokens: null };
  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.includes('text/event-stream') && response.body) {
    const { stream, usageDone } = tapSseUsageStream(response.body, provider);
    return {
      usage: empty,
      usageDone,
      response: new Response(stream, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      }),
    };
  }

  if (!contentType.includes('application/json')) return { usage: empty, response };

  try {
    const payload = await response.clone().json() as {
      usage?: AnthropicUsagePayload & OpenAiUsagePayload;
    };
    const usage = payload.usage ?? {};

    return {
      usage: provider.kind === 'anthropic' ? usageFromAnthropicUsage(usage) : usageFromOpenAiUsage(usage),
      response,
    };
  } catch {
    return { usage: empty, response };
  }
}

function summarizeErrorPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as {
    error?: { message?: unknown; type?: unknown; code?: unknown } | string;
    message?: unknown;
  };
  if (typeof record.error === 'string') return record.error;
  if (record.error && typeof record.error === 'object') {
    const parts = [record.error.type, record.error.code, record.error.message].filter((part): part is string => typeof part === 'string' && Boolean(part));
    if (parts.length > 0) return parts.join(' · ');
  }
  return typeof record.message === 'string' ? record.message : null;
}

/**
 * 提取上游错误摘要：优先保留结构化 error.message/type/code，失败时截取文本并脱敏。
 */
async function upstreamErrorSummary(response: Response) {
  if (response.ok) return null;
  try {
    const contentType = response.headers.get('content-type') ?? '';
    const text = await response.clone().text();
    if (!text) return response.statusText;
    if (contentType.includes('application/json')) {
      try {
        const parsed = JSON.parse(text) as unknown;
        return redactSensitiveText(summarizeErrorPayload(parsed) ?? text);
      } catch {
        return redactSensitiveText(text);
      }
    }
    return redactSensitiveText(text);
  } catch {
    return response.statusText;
  }
}

function providerErrorResponse(provider: Provider | null, error: unknown) {
  if (provider?.kind === 'anthropic') {
    return anthropicErrorResponse('api_error', 'Upstream provider request failed', { status: 502 });
  }

  return Response.json(
    { error: { message: 'Upstream provider request failed', detail: redactError(error) } },
    { status: 502 },
  );
}

function providerKeyErrorResponse(provider: Provider) {
  const message = 'Provider API key decrypt failed. Check GATEWAY_KEY_ENCRYPTION_SECRET or re-save this Provider key.';
  return provider.kind === 'anthropic'
    ? anthropicErrorResponse('authentication_error', message, { status: 500 })
    : Response.json({ error: { message } }, { status: 500 });
}

function resolveClientId(request: Request, override?: string | null) {
  const raw = override?.trim() || request.headers.get(clientIdHeader)?.trim();
  if (!raw) return null;
  // 仅保留安全字符，并映射为短哈希，避免日志存入超长或敏感客户端标识。
  const normalized = raw.slice(0, 128).replace(/[^\w.:@/-]+/g, '_');
  return hashClientId(normalized);
}

async function fetchProvider(
  request: Request,
  provider: Provider,
  upstreamPath: string,
  resolution: ModelResolution,
  body: ProxyBody,
  clientId: string | null,
) {
  const startedAt = performance.now();

  if (isEncryptedSecret(provider.apiKey)) {
    // 解密失败时不要把 enc:v1 密文当成真实 Provider Key 发给上游。
    await store.appendLog({
      providerId: provider.id,
      providerName: provider.name,
      path: upstreamPath,
      method: request.method,
      model: resolution.upstreamModel,
      requestedModel: resolution.requestedModel,
      upstreamModel: resolution.upstreamModel,
      clientId,
      tenantId: resolution.tenantId ?? null,
      status: 500,
      durationMs: 0,
      error: 'Provider API key decrypt failed',
    });
    return { upstream: providerKeyErrorResponse(provider), error: null };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), proxyTimeoutMs());

  try {
    const upstream = await fetch(upstreamUrl(request, provider, upstreamPath), {
      method: request.method,
      headers: cloneForwardHeaders(request, provider),
      body: bodyForAttempt(body),
      signal: controller.signal,
      // Node/Next 代理流式请求需要 duplex，类型定义暂未完全覆盖。
      duplex: 'half',
    } as RequestInit & { duplex: 'half' });

    const { usage, response, usageDone } = await readUsageTokens(upstream, provider);
    const errorSummary = await upstreamErrorSummary(upstream);
    const baseLog = {
      providerId: provider.id,
      providerName: provider.name,
      path: upstreamPath,
      method: request.method,
      model: resolution.upstreamModel,
      requestedModel: resolution.requestedModel,
      upstreamModel: resolution.upstreamModel,
      clientId,
      tenantId: resolution.tenantId ?? null,
      status: upstream.status,
      error: upstream.ok ? null : errorSummary ?? upstream.statusText,
    };

    if (usageDone) {
      // SSE 成功响应要先把流返回给客户端；usage 在流结束后补写，避免阻塞实时输出。
      void usageDone.then((streamUsage) => store.appendLog({
        ...baseLog,
        durationMs: Math.round(performance.now() - startedAt),
        ...streamUsage,
      })).catch(() => undefined);
    } else {
      await store.appendLog({
        ...baseLog,
        durationMs: Math.round(performance.now() - startedAt),
        ...usage,
      });
    }

    return { upstream: response, error: null };
  } catch (error) {
    await store.appendLog({
      providerId: provider.id,
      providerName: provider.name,
      path: upstreamPath,
      method: request.method,
      model: resolution.upstreamModel,
      requestedModel: resolution.requestedModel,
      upstreamModel: resolution.upstreamModel,
      clientId,
      tenantId: resolution.tenantId ?? null,
      status: 502,
      durationMs: Math.round(performance.now() - startedAt),
      error: redactError(error),
    });

    return { upstream: null, error };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * 透明代理请求到上游 Provider。默认不改写 body，优先保持 Claude Code / SDK 的流式与 tool use 兼容性。
 */
export async function proxyToProvider(request: Request, provider: Provider, upstreamPath: string, resolutionOrModel?: ModelResolution | string | null) {
  return proxyToProviders(request, [provider], upstreamPath, resolutionOrModel);
}

function appendQuotaHeaders(
  headers: Headers,
  quota: Awaited<ReturnType<typeof store.quotaStatus>>,
  clientQuota?: {
    clientId: string | null;
    dailyTokenLimit: number | null;
    dailyTokens: number;
    dailyUsageRatio: number | null;
    quotaExceeded: boolean;
    quotaDate: string;
  },
) {
  // 配额状态通过响应头返回，避免修改 JSON/SSE body 破坏客户端兼容性。
  headers.set('x-gateway-quota-daily-tokens', String(quota.dailyTokens));
  if (quota.dailyTokenLimit !== null) headers.set('x-gateway-quota-daily-limit', String(quota.dailyTokenLimit));
  if (quota.dailyUsageRatio !== null) headers.set('x-gateway-quota-daily-ratio', quota.dailyUsageRatio.toFixed(6));
  if (quota.softWarning) headers.set('x-gateway-quota-warning', 'daily-token-usage-over-soft-limit');
  if (clientQuota?.clientId) {
    headers.set('x-gateway-client-id', clientQuota.clientId);
    headers.set('x-gateway-client-quota-daily-tokens', String(clientQuota.dailyTokens));
    if (clientQuota.dailyTokenLimit !== null) headers.set('x-gateway-client-quota-daily-limit', String(clientQuota.dailyTokenLimit));
  }
}

/**
 * 依次尝试多个同类 Provider。默认仅网络错误和上游 5xx 会 fallback；若 settings.retryOnRateLimit=true，则 429 也可切换备用 Provider。
 *
 * @param request 入口请求（本地鉴权后）
 * @param providers 已选候选，按优先级/轮询序
 * @param upstreamPath 上游路径如 `/v1/messages`
 * @param resolutionOrModel 完整 ModelResolution 或仅模型字符串
 * @returns 带 CORS 与配额响应头的 Response
 * @sideEffect 写请求日志、可能多次上游 fetch
 */
export async function proxyToProviders(request: Request, providers: Provider[], upstreamPath: string, resolutionOrModel?: ModelResolution | string | null) {
  const explicit = typeof resolutionOrModel === 'object' && resolutionOrModel !== null ? resolutionOrModel : null;
  const clientId = resolveClientId(request, explicit?.clientId);
  const resolution = explicit ?? await resolveRequestModel(request, typeof resolutionOrModel === 'string' ? resolutionOrModel : null);
  // 一次读状态派生全部门禁，避免热路径多次 full-state read
  const gate = await store.requestGateStatus({
    clientId,
    clientDailyTokenLimit: explicit?.clientDailyTokenLimit,
    model: resolution.upstreamModel,
    tenantId: explicit?.tenantId ?? null,
  });
  const { quota, settings, clientQuota, modelBudget, tenantQuota } = gate;

  if (quota.quotaExceeded) {
    const provider = providers[0] ?? null;
    const message = `Daily token quota exceeded: ${quota.dailyTokens}/${quota.dailyTokenLimit}`;
    return withCors(provider?.kind === 'anthropic'
      ? anthropicErrorResponse('rate_limit_error', message, { status: 429 })
      : Response.json({ error: { message } }, { status: 429 }));
  }
  if (quota.monthlyHardExceeded) {
    const provider = providers[0] ?? null;
    const message = `Monthly cost hard budget exceeded: ${quota.monthlyEstimatedCost}/${quota.monthlyCostHardBudget}`;
    return withCors(provider?.kind === 'anthropic'
      ? anthropicErrorResponse('rate_limit_error', message, { status: 429 })
      : Response.json({ error: { message } }, { status: 429 }));
  }
  if (modelBudget.exceeded) {
    const provider = providers[0] ?? null;
    const message = `Model monthly budget exceeded for ${modelBudget.model}: ${modelBudget.monthlyEstimatedCost}/${modelBudget.monthlyBudget}`;
    return withCors(provider?.kind === 'anthropic'
      ? anthropicErrorResponse('rate_limit_error', message, { status: 429 })
      : Response.json({ error: { message } }, { status: 429 }));
  }
  if (clientQuota.quotaExceeded) {
    const provider = providers[0] ?? null;
    const message = `Client daily token quota exceeded: ${clientQuota.dailyTokens}/${clientQuota.dailyTokenLimit}`;
    return withCors(provider?.kind === 'anthropic'
      ? anthropicErrorResponse('rate_limit_error', message, { status: 429 })
      : Response.json({ error: { message } }, { status: 429 }));
  }
  if (tenantQuota?.quotaExceeded) {
    const provider = providers[0] ?? null;
    const message = `Tenant daily token quota exceeded: ${tenantQuota.dailyTokens}/${tenantQuota.dailyTokenLimit}`;
    return withCors(provider?.kind === 'anthropic'
      ? anthropicErrorResponse('rate_limit_error', message, { status: 429 })
      : Response.json({ error: { message } }, { status: 429 }));
  }

  const body = await replayableBody(request, providers, resolution);
  let lastProvider: Provider | null = providers[0] ?? null;
  let lastError: unknown = new Error('No enabled provider configured');

  for (const [index, provider] of providers.entries()) {
    lastProvider = provider;
    const { upstream, error } = await fetchProvider(request, provider, upstreamPath, resolution, body, clientId);
    if (upstream) {
      // 仍有候选且状态可重试时，不返回当前响应，继续下一个
      if (index < providers.length - 1 && shouldRetryProvider(upstream.status, settings.retryOnRateLimit)) {
        continue;
      }

      const headers = new Headers(upstream.headers);
      appendQuotaHeaders(headers, quota, clientQuota);

      return withCors(new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers,
      }));
    }

    lastError = error;
  }

  return withCors(providerErrorResponse(lastProvider, lastError));
}
