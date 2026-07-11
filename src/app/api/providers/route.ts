import { parseJsonBody, providerSchema, validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 列出 Provider 摘要（含 hasApiKey / modelCache，不含明文 Key）。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  return Response.json(await store.listProviderSummaries());
}

/**
 * 创建 Provider。
 * @requires x-admin-token
 * @returns 201 + ProviderSummary
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const parsed = providerSchema.safeParse(body.data);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const provider = await store.createProvider(parsed.data);
  return Response.json(store.toProviderSummary(provider), { status: 201 });
}
