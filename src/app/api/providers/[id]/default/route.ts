import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { id } = await context.params;
  const provider = await store.setDefaultProvider(id);
  if (!provider) return Response.json({ error: 'Provider not found' }, { status: 404 });
  return Response.json(store.toProviderSummary(provider));
}
