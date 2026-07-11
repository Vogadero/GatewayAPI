import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { GatewayState } from './types';
import { atomicWriteFile } from './utils';

const snapshotFile = join(process.cwd(), 'data', 'gateway-config.snapshot.json');

/**
 * 将配置层（不含日志）快照到独立文件，作为配置导出/迁移基础。
 */
export async function writeConfigSnapshot(state: GatewayState) {
  const snapshot = {
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    providers: state.providers,
    aliases: state.aliases,
    costs: state.costs,
    clients: state.clients,
    settings: state.settings,
    modelCaches: state.modelCaches,
  };
  await atomicWriteFile(snapshotFile, JSON.stringify(snapshot, null, 2), 'utf8');
}

/**
 * 读取配置快照；文件不存在时返回 null。
 * @returns 未校验结构的 JSON 或 null
 */
export async function readConfigSnapshot() {
  try {
    return JSON.parse(await readFile(snapshotFile, 'utf8')) as unknown;
  } catch {
    return null;
  }
}
