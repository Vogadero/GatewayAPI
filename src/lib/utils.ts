import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { redactError } from './security';

/**
 * 本地日历日键 `YYYY-MM-DD`（按运行环境时区）。
 * @param value 可选时刻，默认现在
 */
export function localDateKey(value = new Date()) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 当前 UTC ISO 时间字符串。 */
export function nowIso() {
  return new Date().toISOString();
}

/** 与 redactError 等价；保留别名避免调用方大面积改名。 */
export function compactError(error: unknown) {
  return redactError(error);
}

/** 去掉首尾空白与尾部斜杠。 */
export function normalizeBaseUrl(baseUrl: string) {
  return baseUrl.trim().replace(/\/+$/, '');
}

/**
 * 规范化 Provider 根地址。代理路由会显式追加 /v1/...，因此用户填到 /v1 时入库前先回退到服务根，避免转发成 /v1/v1/...
 * @param baseUrl 用户输入
 */
export function normalizeProviderBaseUrl(baseUrl: string) {
  return normalizeBaseUrl(baseUrl).replace(/\/v1$/i, '');
}

/**
 * 拼接 base 与 path，保证单斜杠。
 * @param baseUrl 服务根
 * @param path 以 / 开头的路径
 */
export function joinUrl(baseUrl: string, path: string) {
  return `${normalizeBaseUrl(baseUrl)}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 安全 JSON.parse，失败返回 null。
 * @typeParam T 期望类型（仅编译期）
 */
export function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

/**
 * 原子写文件：先写临时文件再 rename，降低进程中断导致半写入的概率。
 * @param targetPath 目标路径
 * @param data 文本或二进制
 * @param encoding 文本编码，默认 utf8
 * @sideEffect 创建父目录、写临时文件、rename 覆盖
 */
export async function atomicWriteFile(targetPath: string, data: string | Buffer, encoding: BufferEncoding = 'utf8') {
  await mkdir(dirname(targetPath), { recursive: true });
  const tempFile = `${targetPath}.${process.pid}.tmp`;
  if (typeof data === 'string') {
    await writeFile(tempFile, data, encoding);
  } else {
    await writeFile(tempFile, data);
  }
  await rename(tempFile, targetPath);
}
