import { validateAdminAccess } from '@/lib/config';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 列出 审计事件。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Math.max(Number(searchParams.get('limit') ?? 100), 1), 500);
  const tenantId = searchParams.get('tenantId')?.trim() || null;
  return Response.json(await store.listAudit(limit, tenantId));
}
