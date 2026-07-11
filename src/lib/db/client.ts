import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as schema from './schema';

/** 主库文件：`data/gateway.db`（配置 + 日志 + 日配额）。 */
const dbFile = join(process.cwd(), 'data', 'gateway.db');

// 启动期确保目录存在；失败会在后续 execute 暴露
mkdirSync(dirname(dbFile), { recursive: true });

const client = createClient({
  // Windows 路径需转为 file: URL 使用的正斜杠
  url: `file:${dbFile.replace(/\\/g, '/')}`,
});

/** Drizzle ORM 实例。 */
export const db = drizzle(client, { schema });
/** 原生 libsql 客户端（DDL / 原子 SQL）。 */
export const drizzleClient = client;
/** 主库绝对路径。 */
export const drizzleDbFile = dbFile;
