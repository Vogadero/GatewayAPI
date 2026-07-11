import { checkProviderHealth } from '@/lib/provider-health';
import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

type HealthMode = 'inference' | 'models';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const mode = readHealthMode(request);
  const { id } = await context.params;
  const provider = (await store.listProviders()).find((item) => item.id === id);
  if (!provider) return Response.json({ error: 'Provider not found' }, { status: 404 });

  const result = await checkProviderHealth(provider, mode);
  if (mode === 'models' && result.ok && result.models?.length) {
    await store.saveProviderModelCache({ providerId: provider.id, models: result.models, checkedAt: result.checkedAt });
  }
  await store.appendLog({
    providerId: provider.id,
    providerName: provider.name,
    path: result.path ?? (provider.kind === 'anthropic' ? '/v1/messages' : '/v1/chat/completions'),
    method: result.method ?? 'POST',
    model: mode === 'models' ? null : provider.defaultModel,
    status: result.status ?? 0,
    durationMs: result.latencyMs,
    error: result.ok ? null : result.message,
  });

  // 健康检查失败属于被检查对象的结果，不作为本地 API 调用失败处理，便于 Dashboard 展示详情。
  return Response.json(result);
}

function readHealthMode(request: Request): HealthMode {
  const mode = new URL(request.url).searchParams.get('mode');
  return mode === 'models' ? 'models' : 'inference';
}
