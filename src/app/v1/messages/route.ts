/** Anthropic Messages 兼容入口：鉴权 -> 选 Provider -> 透明代理。 */
import { anthropicErrorResponse, providerOverrideHeader, validateLocalAccess } from '@/lib/config';
import { extractModel, handleOptions, proxyToProviders, resolveRequestModel, withCors } from '@/lib/proxy';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

async function handle(request: Request) {
  if (request.method === 'OPTIONS') return handleOptions();

  const auth = await validateLocalAccess(request);
  if (auth.error) return withCors(auth.error);

  const model = await extractModel(request);
  const resolution = await resolveRequestModel(request, model);
  const providers = await store.selectProviders({
    kind: 'anthropic',
    model: resolution.upstreamModel,
    providerId: request.headers.get(providerOverrideHeader) ?? resolution.providerId,
    tenantId: auth.tenantId,
  });
  if (providers.length === 0) {
    return withCors(anthropicErrorResponse('overloaded_error', 'No enabled Anthropic provider configured', { status: 503 }));
  }

  return proxyToProviders(request, providers, '/v1/messages', {
    ...resolution,
    clientId: auth.clientId,
    clientDailyTokenLimit: auth.dailyTokenLimit,
    tenantId: auth.tenantId,
  });
}

export const POST = handle;
export const OPTIONS = handle;
