/**
 * 可选 SMTP 直发。通过环境变量启用，不强制安装时也能编译：
 * `GATEWAY_SMTP_HOST` / `GATEWAY_SMTP_PORT` / `GATEWAY_SMTP_USER` /
 * `GATEWAY_SMTP_PASS` / `GATEWAY_SMTP_FROM` / `GATEWAY_SMTP_TO`
 */
export type SmtpMessage = {
  subject: string;
  text: string;
  html?: string;
};

/**
 * 是否已配置 SMTP 最小字段（host + to）。
 */
export function smtpConfigured() {
  return Boolean(process.env.GATEWAY_SMTP_HOST?.trim() && process.env.GATEWAY_SMTP_TO?.trim());
}

/**
 * 发送一封 SMTP 邮件。
 * @param message 主题与正文
 * @returns sent 状态；失败原因不抛错，便于告警链路静默降级
 * @sideEffect 网络出站；动态 import nodemailer
 */
export async function sendSmtpMail(message: SmtpMessage) {
  if (!smtpConfigured()) {
    return { sent: false as const, reason: 'smtp-not-configured' as const };
  }

  const host = process.env.GATEWAY_SMTP_HOST!.trim();
  const port = Number(process.env.GATEWAY_SMTP_PORT ?? 587);
  const user = process.env.GATEWAY_SMTP_USER?.trim();
  const pass = process.env.GATEWAY_SMTP_PASS?.trim();
  const from = process.env.GATEWAY_SMTP_FROM?.trim() || user || 'cc-gateway@localhost';
  const to = process.env.GATEWAY_SMTP_TO!.trim();

  try {
    // 动态导入，避免未安装 nodemailer 时整个应用无法启动
    const nodemailer = await import('nodemailer').catch(() => null as any);
    if (!nodemailer?.createTransport) {
      return { sent: false as const, reason: 'nodemailer-missing' as const };
    }

    const transporter = nodemailer.createTransport({
      host,
      port: Number.isFinite(port) ? port : 587,
      secure: port === 465,
      auth: user && pass ? { user, pass } : undefined,
    });

    const info = await transporter.sendMail({
      from,
      to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });

    return { sent: true as const, messageId: info.messageId as string | undefined };
  } catch {
    return { sent: false as const, reason: 'smtp-error' as const };
  }
}
