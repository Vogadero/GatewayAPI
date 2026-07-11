/** OpenAI-compatible / 通用 /v1/* catch-all 透明代理入口。 */
import { defaultCapabilityForPath } from '@/lib/capabilities';
import { anthropicErrorResponse, providerOverrideHeader, validateLocalAccess } from '@/lib/config';
import { extractModel, handleOptions, proxyToProviders, resolveRequestModel, withCors } from '@/lib/proxy';
import { providerKindForPath } from '@/lib/routing';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

async function handle(request: Request, context: RouteContext) {
  if (request.method === 'OPTIONS') return handleOptions();

  const auth = await validateLocalAccess(request);
  if (auth.error) return withCors(auth.error);

  const { path } = await context.params;
  const upstreamPath = `/v1/${path.join('/')}`;
  const model = await extractModel(request);
  const resolution = await resolveRequestModel(request, model);
  const providerKind = providerKindForPath(upstreamPath, request.headers.has('anthropic-version'));
  const requiredCapability = defaultCapabilityForPath(upstreamPath);
  const providers = await store.selectProviders({
    kind: providerKind,
    model: resolution.upstreamModel,
    providerId: request.headers.get(providerOverrideHeader) ?? resolution.providerId,
    requiredCapability,
    tenantId: auth.tenantId,
  });

  if (providers.length === 0) {
    // OpenAI-compatible 路由保留 OpenAI 常见错误外形；Anthropic 路由返回 Anthropic 标准 error envelope。
    const error = upstreamPath === '/v1/chat/completions'
      ? Response.json({ error: { message: 'No enabled provider configured' } }, { status: 503 })
      : anthropicErrorResponse('overloaded_error', 'No enabled provider configured', { status: 503 });
    return withCors(error);
  }

  return proxyToProviders(request, providers, upstreamPath, {
    ...resolution,
    clientId: auth.clientId,
    clientDailyTokenLimit: auth.dailyTokenLimit,
    tenantId: auth.tenantId,
  });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
