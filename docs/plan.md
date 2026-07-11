# 开发规划

## 借鉴来源

- `claude-code-hub`：Web 管理面板、用户可读的 Provider/Key/统计视图。
- `axonhub`：Provider 抽象、failover、成本控制、tracing 思路。
- `new-api`：OpenAI-compatible 路由、统一模型入口、日志与额度概念。
- `sub2api`：订阅/多来源统一出口的产品定位。
- `cc-switch`：本地快速切换 Provider、面向开发者的轻量体验。

## MVP 功能点

1. Provider 管理
2. 本地代理（Anthropic / OpenAI-compatible + SSE）
3. 请求日志与用量
4. 配置复制与加密备份
5. 增强：failover、别名、成本、Drizzle、Tauri、多租户、告警

## 当前完成度（2026-07-11）

- 已完成核心网关、管理面板、Drizzle 主库、多租户、告警通道（webhook/钉钉/邮件中继/SMTP）、能力路由预筛选、路由模拟、诊断。
- 已完成：sql.js 退役（兼容 re-export）、store mutators 物理拆分、Tauri 托盘菜单与图标占位。

## 仍可继续增强（环境依赖）

1. 本机执行 `npm install` 清理历史 node_modules 缓存（package.json 已无 sql.js）。
2. 本机 Rust/WebView2 + 正式图标后执行 `npm run tauri:build` 产出安装包。
3. 可选：完全删除 `sqlite-logs.ts` 文件（当前仅为 re-export，无运行时 sql.js）。
