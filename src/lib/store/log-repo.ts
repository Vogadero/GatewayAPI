import type { RequestLog, RequestLogQuery } from '../types';
import { listLogsFromDrizzle, listLogsPageFromDrizzle } from '../db/repository';
import { applyLogQuery } from './helpers';

/**
 * 日志查询仓储：权威源为 Drizzle；JSON 窗口仅作兼容回退。
 *
 * @param options.query 数字 limit 或完整筛选对象
 * @param options.memoryLogs 当前进程 JSON 短期窗口（新到旧）
 * @returns 命中筛选的日志切片；不修改入参数组
 */
export async function queryLogs(options: {
  query: number | RequestLogQuery;
  memoryLogs: RequestLog[];
}) {
  const normalized = typeof options.query === 'number' ? { limit: options.query } : options.query;
  try {
    const drizzleLogs = await listLogsFromDrizzle(normalized);
    // offset>0 时即使空结果也视为权威页，避免错误回退到 JSON 首页
    if (drizzleLogs.length || (normalized.offset ?? 0) > 0) {
      return drizzleLogs;
    }
  } catch {
    // Drizzle 不可用时回退内存窗口
  }
  const limit = normalized.limit ?? 100;
  const offset = Math.max(0, normalized.offset ?? 0);
  return applyLogQuery(options.memoryLogs, normalized).slice(offset, offset + limit);
}

/**
 * 分页查询 Drizzle 历史日志（含 total/hasMore）。
 * @param query 筛选与分页参数
 */
export async function queryLogsPage(query: RequestLogQuery = {}) {
  return listLogsPageFromDrizzle(query);
}
