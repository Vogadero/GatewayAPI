import { validateAdminAccess } from '@/lib/config';
import { redactSensitiveText } from '@/lib/security';
import { store } from '@/lib/store';
import type { RequestLog, RequestLogQuery } from '@/lib/types';

export const runtime = 'nodejs';

const defaultLimit = 100;
const maxLimit = 1000;

function parseBoundedInt(value: string | null, fallback: number, max: number) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

function parseOffset(value: string | null) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

function parseStatus(value: string | null): RequestLogQuery['status'] {
  return value === '2xx' || value === '4xx' || value === '5xx' || value === 'error' ? value : 'all';
}

function redactLogs(logs: RequestLog[]) {
  // 返回前再做一层脱敏兜底，兼容旧日志或未来新增的错误摘要来源。
  return logs.map((log) => ({ ...log, error: log.error ? redactSensitiveText(log.error) : null }));
}

/**
 * 列出 请求日志。
 * @requires x-admin-token
 */
export async function GET(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const url = new URL(request.url);
  const limit = parseBoundedInt(url.searchParams.get('limit'), defaultLimit, maxLimit);
  const offset = parseOffset(url.searchParams.get('offset'));
  const query: RequestLogQuery = {
    limit,
    offset,
    status: parseStatus(url.searchParams.get('status')),
    providerId: url.searchParams.get('providerId'),
    model: url.searchParams.get('model'),
    path: url.searchParams.get('path'),
    clientId: url.searchParams.get('clientId'),
    tenantId: url.searchParams.get('tenantId'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
  };

  if (url.searchParams.get('format') === 'page') {
    // 多取一条用于判断 hasMore，响应仍只返回 limit 条，保持前端分页语义稳定。
    const pageLogs = await store.listLogs({ ...query, limit: limit + 1 });
    const logs = pageLogs.slice(0, limit);
    return Response.json({
      logs: redactLogs(logs),
      page: {
        limit,
        offset,
        returned: logs.length,
        hasMore: pageLogs.length > limit,
      },
    });
  }

  const logs = await store.listLogs(query);
  return Response.json(redactLogs(logs));
}
