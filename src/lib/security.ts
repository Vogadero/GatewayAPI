import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const encryptedPrefix = 'enc:v1:';
const algorithm = 'aes-256-gcm';

function encryptionSecret() {
  return process.env.GATEWAY_KEY_ENCRYPTION_SECRET || process.env.LOCAL_GATEWAY_TOKEN || 'sk-local-dev';
}

function encryptionKey() {
  return createHash('sha256').update(encryptionSecret()).digest();
}

/**
 * 是否为 enc:v1 AES-GCM 密文。
 * @param value 可能是明文或密文 Key
 */
export function isEncryptedSecret(value: string) {
  return value.startsWith(encryptedPrefix);
}

/**
 * 加密 Provider Key 后再落盘。默认复用本地 token 派生密钥，生产环境可用 GATEWAY_KEY_ENCRYPTION_SECRET 覆盖。
 */
export function encryptSecret(value: string) {
  if (!value || isEncryptedSecret(value)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${encryptedPrefix}${Buffer.concat([iv, tag, encrypted]).toString('base64')}`;
}

/**
 * 读取旧版明文 Key 或新版密文 Key。解密失败时返回原值，让调用方在健康检查/代理阶段暴露配置错误。
 */
export function decryptSecret(value: string) {
  if (!isEncryptedSecret(value)) return value;
  try {
    const payload = Buffer.from(value.slice(encryptedPrefix.length), 'base64');
    const iv = payload.subarray(0, 12);
    const tag = payload.subarray(12, 28);
    const encrypted = payload.subarray(28);
    const decipher = createDecipheriv(algorithm, encryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return value;
  }
}

/**
 * 脱敏文本中的 token/key/Bearer 等敏感片段，并截断到 500 字符。
 * @param value 任意日志/错误原文
 */
export function redactSensitiveText(value: string) {
  return value
    .replace(/([?&](?:api_?key|key|token|access_token|refresh_token|id_token|session_token|client_secret|secret|password)=)[^&\s]+/gi, '$1***')
    .replace(/\b(authorization|x-api-key|cookie|set-cookie)\s*[:=]\s*Bearer\s+[^\s,;}]+/gi, '$1: Bearer ***')
    .replace(/\b(authorization|x-api-key|cookie|set-cookie)\s*[:=]\s*[^\s,;}]+/gi, '$1: ***')
    .replace(/sk-(?:ant-|proj-)?[A-Za-z0-9_-]{8,}/g, 'sk-***')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer ***')
    .replace(/("(?:api[_-]?key|authorization|token|access_token|refresh_token|id_token|session_token|client_secret|secret|password|cookie|set-cookie)"\s*:\s*")[^"]+/gi, '$1***')
    .slice(0, 500);
}

/**
 * 将 Error/未知值转为脱敏短消息。
 * @param error 捕获的异常
 */
export function redactError(error: unknown) {
  return redactSensitiveText(error instanceof Error ? error.message : String(error));
}

export type EncryptedBackupEnvelope = {
  format: 'cc-gateway-backup';
  version: 1;
  kdf: 'scrypt';
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
  createdAt: string;
};

function derivePassphraseKey(passphrase: string, salt: Buffer) {
  // scrypt 参数兼顾本机备份安全性与 Windows CPU 开销。
  return scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

/**
 * 使用用户 passphrase 加密任意 JSON/文本载荷，生成可导出的备份信封。
 */
export function encryptWithPassphrase(plaintext: string, passphrase: string, createdAt = new Date().toISOString()): EncryptedBackupEnvelope {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters');
  }
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = derivePassphraseKey(passphrase, salt);
  const cipher = createCipheriv(algorithm, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    format: 'cc-gateway-backup',
    version: 1,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    createdAt,
  };
}

/**
 * 解密 passphrase 保护的备份信封；passphrase 错误时抛出明确错误，避免半解密状态。
 */
export function decryptWithPassphrase(envelope: EncryptedBackupEnvelope, passphrase: string) {
  if (envelope.format !== 'cc-gateway-backup' || envelope.version !== 1) {
    throw new Error('Unsupported backup format');
  }
  if (!passphrase) throw new Error('Passphrase is required');
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
  const key = derivePassphraseKey(passphrase, salt);
  const decipher = createDecipheriv(algorithm, key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Invalid passphrase or corrupted backup');
  }
}

/**
 * 生成稳定的短哈希，供客户端 ID 归一化展示，避免日志直接存超长标识。
 */
export function hashClientId(clientId: string) {
  return createHash('sha256').update(clientId).digest('hex').slice(0, 16);
}

export function safeEqualText(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
