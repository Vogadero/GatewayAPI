import { parseJsonBody, validateAdminAccess } from '@/lib/config';
import { sendWebhookAlert } from '@/lib/alerts';
import { store } from '@/lib/store';

export const runtime = 'nodejs';

/**
 * 手动发送一条测试 Webhook，便于验证告警通道配置。
 */
/**
 * 创建 告警测试。
 * @requires x-admin-token
 */
export async function POST(request: Request) {
  const authError = validateAdminAccess(request);
  if (authError) return authError;

  const body = await parseJsonBody(request);
  if (!body.ok) return body.response;

  const settings = await store.getSettings();
  const result = await sendWebhookAlert(settings, {
    type: 'manual',
    title: '测试告警',
    detail: typeof (body.data as { message?: unknown })?.message === 'string'
      ? String((body.data as { message?: string }).message)
      : 'CC Gateway Lite webhook test',
    severity: 'info',
    at: new Date().toISOString(),
  });

  return Response.json(result, { status: result.sent ? 200 : 400 });
}
