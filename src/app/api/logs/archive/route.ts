import { validateAdminAccess } from '@/lib/config';
import { listLogsPageFromDrizzle } from '@/lib/db/repository';

export const runtime = 'nodejs';

/**
 * 查询 Drizzle 主库历史日志，可覆盖超过 JSON 短期窗口的时间范围。
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const result = await listLogsPageFromDrizzle({
    limit: Number(searchParams.get('limit') ?? 100),
    offset: Number(searchParams.get('offset') ?? 0),
    status: (searchParams.get('status') as 'all' | '2xx' | '4xx' | '5xx' | 'error' | null) ?? 'all',
    providerId: searchParams.get('providerId'),
    model: searchParams.get('model'),
    path: searchParams.get('path'),
    clientId: searchParams.get('clientId'),
    tenantId: searchParams.get('tenantId'),
    from: searchParams.get('from'),
    to: searchParams.get('to'),
  });

  return Response.json(result);
}
