import { createHash, createHmac } from 'node:crypto';
import type { GatewaySettings } from './types';
import { sendSmtpMail, smtpConfigured } from './mail';

export type AlertEvent = {
  type: 'soft-budget' | 'hard-budget' | 'high-error-rate' | 'manual' | 'tenant-quota';
  title: string;
  detail: string;
  severity: 'info' | 'warning' | 'error';
  at: string;
  meta?: Record<string, unknown>;
};

/** 进程内冷却表：key -> 上次发送时间戳。 */
const recentAlertKeys = new Map<string, number>();

/**
 * 是否处于静默时段（支持跨午夜）。
 * @param settings 含 quiet hours 起止小时
 * @param now 可注入时钟便于测试
 */
function quietHoursActive(settings: GatewaySettings, now = new Date()) {
  const start = settings.alertQuietHoursStart;
  const end = settings.alertQuietHoursEnd;
  if (start == null || end == null) return false;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return false;
  if (start === end) return false;
  const hour = now.getHours();
  // 跨午夜：22-7 表示 22:00-次日 07:00 静默
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function cooldownMs(settings: GatewaySettings) {
  const minutes = settings.alertCooldownMinutes ?? 10;
  return Math.max(1, minutes) * 60 * 1000;
}

/**
 * 冷却与静默门禁；通过时写入冷却表。
 * @returns ok 或 reason
 * @sideEffect 成功放行时更新 recentAlertKeys
 */
function shouldSend(settings: GatewaySettings, key: string) {
  if (quietHoursActive(settings)) return { ok: false as const, reason: 'quiet-hours' as const };
  const now = Date.now();
  const last = recentAlertKeys.get(key) ?? 0;
  if (now - last < cooldownMs(settings)) return { ok: false as const, reason: 'cooldown' as const };
  recentAlertKeys.set(key, now);
  return { ok: true as const };
}

/**
 * 按通道构造出站 JSON 载荷。
 * @remarks smtp 通道不走此函数，直接调用 sendSmtpMail
 */
function buildPayload(settings: GatewaySettings, event: AlertEvent) {
  const channel = settings.alertChannel ?? 'webhook';
  if (channel === 'dingtalk') {
    return {
      msgtype: 'markdown',
      markdown: {
        title: event.title,
        text: `### ${event.title}\n\n- 级别：${event.severity}\n- 时间：${event.at}\n- 详情：${event.detail}\n\n> source: cc-gateway-lite`,
      },
    };
  }
  if (channel === 'email-webhook') {
    return {
      subject: `[CC Gateway] ${event.title}`,
      text: `${event.detail}\n\nseverity=${event.severity}\nat=${event.at}`,
      html: `<h3>${event.title}</h3><p>${event.detail}</p><p>severity=${event.severity}<br/>at=${event.at}</p>`,
      event,
      source: 'cc-gateway-lite',
    };
  }
  return {
    source: 'cc-gateway-lite',
    channel,
    ...event,
  };
}

/**
 * 钉钉机器人加签：timestamp + HMAC-SHA256。
 * @param url 机器人 webhook
 * @param secret 加签 secret；空则原样返回
 */
function withDingTalkSign(url: string, secret: string | null | undefined) {
  if (!secret?.trim()) return url;
  const timestamp = Date.now();
  const stringToSign = `${timestamp}\n${secret}`;
  const sign = encodeURIComponent(createHmac('sha256', secret).update(stringToSign).digest('base64'));
  const joiner = url.includes('?') ? '&' : '?';
  return `${url}${joiner}timestamp=${timestamp}&sign=${sign}`;
}

/**
 * 向配置的告警通道发送事件。失败静默，不阻断主链路。
 * @param settings 通道与冷却配置
 * @param event 告警内容
 * @returns 发送结果；never throws
 * @sideEffect 出站 HTTP 或 SMTP
 */
export async function sendWebhookAlert(settings: GatewaySettings, event: AlertEvent) {
  const key = createHash('sha1').update(`${event.type}:${event.title}:${event.detail}`).digest('hex');
  const gate = shouldSend(settings, key);
  if (!gate.ok) return { sent: false as const, reason: gate.reason };

  const channel = settings.alertChannel ?? 'webhook';

  // SMTP 直发：不依赖 webhook URL
  if (channel === 'smtp') {
    if (!smtpConfigured()) return { sent: false as const, reason: 'smtp-not-configured' as const, channel };
    const result = await sendSmtpMail({
      subject: `[CC Gateway] ${event.title}`,
      text: `${event.detail}\n\nseverity=${event.severity}\nat=${event.at}`,
      html: `<h3>${event.title}</h3><p>${event.detail}</p><p>severity=${event.severity}<br/>at=${event.at}</p>`,
    });
    return { ...result, channel };
  }

  const rawUrl = settings.alertWebhookUrl?.trim();
  if (!rawUrl) return { sent: false as const, reason: 'no-webhook' as const, channel };
  const url = channel === 'dingtalk' ? withDingTalkSign(rawUrl, settings.alertDingTalkSecret) : rawUrl;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(buildPayload(settings, event)),
    });
    return { sent: response.ok, status: response.status, channel };
  } catch {
    return { sent: false as const, reason: 'network' as const, channel };
  }
}

/**
 * 根据用量汇总触发软/硬预算告警。
 * @sideEffect 可能发送告警
 */
export async function maybeAlertBudgets(settings: GatewaySettings, usage: {
  softWarning: boolean;
  monthlySoftWarning: boolean;
  monthlyHardExceeded: boolean;
  quotaExceeded: boolean;
  dailyTokens: number;
  monthlyEstimatedCost: number;
}) {
  if (settings.alertOnSoftBudget && (usage.softWarning || usage.monthlySoftWarning)) {
    await sendWebhookAlert(settings, {
      type: 'soft-budget',
      title: '预算软告警',
      detail: `日 tokens=${usage.dailyTokens}，月成本=${usage.monthlyEstimatedCost}`,
      severity: 'warning',
      at: new Date().toISOString(),
      meta: usage,
    });
  }
  if (settings.alertOnHardBudget && (usage.monthlyHardExceeded || usage.quotaExceeded)) {
    await sendWebhookAlert(settings, {
      type: 'hard-budget',
      title: '预算硬告警',
      detail: `日 tokens=${usage.dailyTokens}，月成本=${usage.monthlyEstimatedCost}`,
      severity: 'error',
      at: new Date().toISOString(),
      meta: usage,
    });
  }
}

/**
 * 样本过少（&lt;10）不告警，避免冷启动噪声。
 * @sideEffect 可能发送告警
 */
export async function maybeAlertErrorRate(settings: GatewaySettings, sample: {
  total: number;
  errored: number;
  averageLatencyMs: number;
}) {
  if (!settings.alertOnHighErrorRate || sample.total < 10) return;
  const rate = sample.errored / sample.total;
  if (rate < (settings.alertErrorRateThreshold ?? 0.3)) return;
  await sendWebhookAlert(settings, {
    type: 'high-error-rate',
    title: '错误率过高',
    detail: `最近 ${sample.total} 条日志错误率 ${(rate * 100).toFixed(1)}%，平均延迟 ${sample.averageLatencyMs}ms`,
    severity: 'warning',
    at: new Date().toISOString(),
    meta: sample,
  });
}

/**
 * 租户日额度触顶时告警（复用硬预算开关）。
 * @sideEffect 可能发送告警
 */
export async function maybeAlertTenantQuota(settings: GatewaySettings, info: {
  tenantId: string;
  dailyTokens: number;
  dailyTokenLimit: number;
}) {
  if (!settings.alertOnHardBudget) return;
  await sendWebhookAlert(settings, {
    type: 'tenant-quota',
    title: `租户 ${info.tenantId} 配额告警`,
    detail: `日 tokens=${info.dailyTokens}/${info.dailyTokenLimit}`,
    severity: 'error',
    at: new Date().toISOString(),
    meta: info,
  });
}
