/**
 * sql.js 镜像已移除。本文件仅作兼容 re-export，新代码请直接使用 `@/lib/db/repository`。
 * @deprecated
 */
export {
  appendLogToDrizzle as appendLogToSqlite,
  listLogsPageFromDrizzle as listSqliteLogs,
  countLogsFromDrizzle as countSqliteLogs,
} from './db/repository';
