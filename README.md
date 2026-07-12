# CC Gateway Lite

CC Gateway Lite 是一个面向个人、本地开发与小团队的 AI Provider 管理和兼容 API 网关。它以 Next.js 控制台提供 Provider、模型、预算、路由、日志和诊断能力，并将 Anthropic Messages API 与 OpenAI-compatible API 请求转发到已配置的上游服务。

项目目前以本地运行优先：应用状态保存在本机 `data/` 目录，Provider API Key 加密后持久化；桌面端采用 Tauri 壳，Windows 安装包由 GitHub Actions 构建。

English documentation: [README.en.md](README.en.md)

## 项目边界

- 适用场景：个人使用、本地开发、受控内网环境、小规模团队的统一上游管理。
- 支持的上游类型：Anthropic API，以及兼容 OpenAI API 形状的 Provider。
- 支持的入口：Anthropic `/v1/messages`、OpenAI-compatible `/v1/chat/completions`，以及通用 `/v1/*` 透明代理入口。
- 不定位为公网多节点网关、完整 IAM 平台、计费系统或替代上游模型服务。
- 桌面安装包提供窗口和系统托盘壳；业务网关与 Dashboard 仍需要 Node.js 运行时。

## 功能清单

### Provider 管理

- 新增、查看、编辑、删除和启用/停用 Provider。
- 支持 `anthropic` 与 `openai-compatible` 两种 Provider 类型。
- 配置 Provider 名称、Base URL、API Key、默认模型和模型前缀。
- 可设置每种 Provider 类型的默认 Provider。
- 内置 Anthropic 官方、OpenAI 官方、本地 OpenAI-compatible 和自定义代理表单模板。
- Provider API Key 通过 AES-256-GCM 加密后写入本地状态；界面与普通导出不返回明文 Key。
- 支持启动时通过环境变量注入 Anthropic 或 OpenAI-compatible Provider；此类运行时 Provider 不写入本地状态文件。
- 支持对单个 Provider 运行 `/models` 检查或轻量推理检查。
- 可批量执行 Provider 健康检查。
- 缓存上游 `/models` 结果，并显示缓存数量、更新时间与过期状态。
- 支持手动刷新模型缓存、清理单个 Provider 的模型缓存，以及按配置间隔后台刷新缓存。

### 模型、能力与路由

- 支持模型别名：将调用方模型名改写为上游模型名。
- 模型别名可绑定特定 Provider，也可由网关自行选择合适 Provider。
- 支持模型前缀匹配；多个前缀命中时采用最长前缀。
- 按请求路径判断协议类型：Anthropic Messages 请求优先选择 Anthropic Provider；OpenAI-compatible 请求选择 OpenAI-compatible Provider。
- 对 `/v1/models`、`/v1/files*`、`/v1/batches*` 等双协议路径，使用 `anthropic-version` 请求头协助判断协议。
- Provider 选择顺序支持 `priority` 与 `round-robin`。
- 支持 `x-gateway-provider-id` 强制指定某个已启用 Provider；该内部头不会转发到上游。
- 可根据 `/models` 缓存推断 Provider 的 vision、tools、embeddings、audio、images 等能力标签。
- 对 embeddings、audio、images 等可识别路径，在有缓存证据时预筛选具备相应能力的候选 Provider。
- 提供路由模拟器：输入 endpoint、模型、Provider override、`anthropic-version` 和能力筛选条件，查看命中的协议、别名、候选、筛选依据、告警和最终 Provider。
- 路由模拟不会发送真实推理请求，也不会推进 round-robin 游标。
- 默认仅在网络异常或上游 5xx 时尝试同类备用 Provider；可选择让 429 也参与 fallback。

### API 兼容与代理行为

- 转发 `GET`、`POST`、`PUT`、`PATCH`、`DELETE` 与 `OPTIONS` 请求。
- 保留请求路径和查询参数，尽量保持请求体透明，降低对 Claude Code、Anthropic SDK、OpenAI SDK 和兼容客户端的影响。
- 模型别名命中时仅改写 JSON 请求体的 `model` 字段。
- 对 OpenAI-compatible 流式请求自动补充 `stream_options.include_usage = true`，尽量取得流结束时的 usage。
- 支持普通 JSON 与 SSE 流式响应的 usage 解析。
- Anthropic usage 会将 prompt cache read/create token 并入输入 token；OpenAI-compatible usage 读取 `prompt_tokens`、`completion_tokens` 和 `total_tokens`。
- 上游请求设有可配置超时，默认 10 分钟；使用 `GATEWAY_PROXY_TIMEOUT_MS` 覆盖。
- 移除本地 `Authorization`、`x-api-key`、`x-admin-token`、Cookie、Provider override 和 client-id 等敏感或内部请求头，避免误传上游。
- Anthropic 上游使用 `x-api-key` 和默认 `anthropic-version`；OpenAI-compatible 上游使用 `Authorization: Bearer`。
- 代理响应包含 CORS 头，并通过响应头返回全局与客户端配额状态。

### 访问控制与安全

- 分离代理 Token 与管理 Token：代理入口使用 `LOCAL_GATEWAY_PROXY_TOKEN`，管理 API 使用 `LOCAL_GATEWAY_ADMIN_TOKEN`。
- 保留 `LOCAL_GATEWAY_TOKEN` 作为旧配置兼容回退值。
- 代理入口接受 `x-api-key` 或 `Authorization: Bearer`；管理 API 只接受 `x-admin-token`。
- 支持为客户端创建独立 proxy token；创建后仅显示一次明文，后续仅保留预览和是否存在的状态。
- 支持 `x-gateway-client-id`，在日志和统计中以稳定短哈希保存客户端标识，减少敏感信息落盘。
- 支持 `x-gateway-tenant-id` 进行轻量租户选择。
- 上游错误和日志会对 token、API Key、Authorization、Cookie、密钥参数等敏感片段脱敏。
- 支持使用口令加密导出可恢复的备份；备份格式使用 scrypt 派生密钥与 AES-256-GCM。

### 配额、成本与告警

- 全局每日 Token 硬上限；达到后拦截代理请求并返回 429。
- 可设置每日 Token 软告警比例。
- 可设置全局月度成本软预算；达到后告警但不拦截。
- 可设置全局月度成本硬预算；达到后拦截代理请求。
- 可按模型配置输入/输出每百万 Token 成本与模型月度硬预算。
- 可对每个客户端配置独立的每日 Token 上限，覆盖全局客户端默认上限。
- 可对租户配置每日 Token 上限。
- 汇总请求数、输入/输出/总 Token、估算成本，并按 Provider、模型、客户端聚合。
- 支持通用 webhook、钉钉机器人、email-webhook 和 SMTP 形式的告警通道配置。
- 可分别为软预算、硬预算和高错误率启用告警。
- 支持错误率阈值、告警冷却时间和可跨午夜的静默时间段。
- 提供告警测试 API。

### 日志、监控与诊断

- 记录请求路径、方法、Provider、请求模型、上游模型、状态码、耗时、Token、估算成本、客户端、租户和已脱敏错误摘要。
- 最近日志支持数量、状态、Provider、模型、路径、客户端、租户和时间范围筛选。
- 支持分页加载更多日志与导出当前筛选结果。
- 本地状态日志保留数量可配置，范围为 100 至 2000 条。
- 请求日志可额外镜像至 `data/gateway-logs.sqlite`，并通过归档 API 查询更长时间窗。
- 提供 endpoint 延迟指标：请求数、平均延迟、最大延迟、错误数和错误率。
- Dashboard 提供延迟趋势和 Provider 平均延迟图表。
- 一键诊断检查网关连通性、管理 Token、Provider `/models`、能力标签、模型别名和最近错误。
- 提供 `/api/health` 健康检查端点。

### 配置、备份与多租户

- 普通配置导出不包含 Provider 明文 API Key，仅包含 `hasApiKey` 摘要。
- 支持导入 Provider、模型别名、模型成本和设置；普通导入中的 Provider 必须提供明文 `apiKey`。
- 支持加密备份导出与导入，用于可恢复 Provider Key 的迁移。
- 配置主存储使用 Drizzle/libsql；`data/gateway-state.json` 作为兼容回退与短期状态载体。
- 配置快照同步写入 `data/gateway-config.snapshot.json`。
- 支持创建、编辑、停用和删除租户，并保留操作审计事件。
- Provider 与客户端凭据可绑定租户；路由优先选择同租户 Provider，再回退到全局 Provider。

### Dashboard 与桌面壳

- Dashboard 覆盖 Provider、别名、成本、客户端、租户、用量、日志、设置、导入导出、诊断和路由模拟工作流。
- 可生成 Claude Code 与 OpenAI-compatible 客户端的 `cmd`、PowerShell、bash、dotenv 环境变量片段。
- Tauri 桌面壳包含主窗口、系统托盘图标、打开面板和退出菜单。
- Windows 安装包由 GitHub Actions 构建为 NSIS `.exe` 和 MSI `.msi`。
- 可选使用 Windows 代码签名证书；未签名安装包可能触发 Windows SmartScreen 警告。

## 环境要求

- Node.js 20 或更高版本。
- npm 10 或与 lockfile 兼容的 npm 版本。
- 本地 Web 开发不需要 Rust。
- 仅在本机构建/运行 Tauri 时需要 Rust、WebView2 和 Tauri CLI。

## 快速开始

```bash
npm install
copy .env.example .env.local
npm run dev
```

打开 `http://localhost:13500`。首次启动后：

1. 编辑 `.env.local`，替换代理 Token、管理 Token 和加密密钥。
2. 在 Dashboard 填入管理 Token 并刷新会话。
3. 添加至少一个 Provider，并执行模型检查或推理检查。
4. 在客户端配置区复制 Claude Code 或 OpenAI SDK 的环境变量。
5. 发起一次请求并在最近请求日志中确认路由、模型、用量和状态码。

验证代码：

```bash
npm run verify
```

生产模式：

```bash
npm run build
npm run start
```

## 环境变量

| 变量 | 是否必填 | 说明 |
|---|---:|---|
| `LOCAL_GATEWAY_PROXY_TOKEN` | 推荐 | 保护 `/v1/*` 代理入口的 Token。 |
| `LOCAL_GATEWAY_ADMIN_TOKEN` | 推荐 | 保护 `/api/*` 管理入口的 Token。 |
| `LOCAL_GATEWAY_TOKEN` | 否 | 旧版兼容 Token；未设置前两项时可作为回退。 |
| `GATEWAY_KEY_ENCRYPTION_SECRET` | 强烈推荐 | 用于加密本地 Provider API Key 的稳定长随机密钥。变更后，旧密钥将无法解密。 |
| `NEXT_PUBLIC_GATEWAY_URL` | 否 | 浏览器侧显示和生成客户端配置时使用的网关地址。 |
| `GATEWAY_UPSTREAM_ANTHROPIC_API_KEY` | 否 | 启动时注入 Anthropic Provider 的 API Key。 |
| `GATEWAY_UPSTREAM_ANTHROPIC_BASE_URL` | 否 | Anthropic 上游 Base URL，默认 `https://api.anthropic.com`。 |
| `GATEWAY_UPSTREAM_ANTHROPIC_MODEL` | 否 | 注入 Anthropic Provider 的默认模型。 |
| `GATEWAY_UPSTREAM_OPENAI_API_KEY` | 否 | 启动时注入 OpenAI-compatible Provider 的 API Key。 |
| `GATEWAY_UPSTREAM_OPENAI_BASE_URL` | 否 | OpenAI-compatible 上游 Base URL，默认 `https://api.openai.com`。 |
| `GATEWAY_UPSTREAM_OPENAI_MODEL` | 否 | 注入 OpenAI-compatible Provider 的默认模型。 |
| `GATEWAY_PROXY_TIMEOUT_MS` | 否 | 单次上游代理超时毫秒数，默认 600000。 |

不要将 `.env.local`、真实 API Key、Token、PFX 证书或解密口令提交到仓库。

## 客户端配置

### Claude Code / Anthropic 客户端

Windows cmd：

```bat
set ANTHROPIC_BASE_URL=http://localhost:13500
set ANTHROPIC_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

PowerShell：

```powershell
$env:ANTHROPIC_BASE_URL = 'http://localhost:13500'
$env:ANTHROPIC_API_KEY = '<LOCAL_GATEWAY_PROXY_TOKEN>'
```

### OpenAI SDK / OpenAI-compatible 客户端

Windows cmd：

```bat
set OPENAI_BASE_URL=http://localhost:13500/v1
set OPENAI_API_KEY=<LOCAL_GATEWAY_PROXY_TOKEN>
```

PowerShell：

```powershell
$env:OPENAI_BASE_URL = 'http://localhost:13500/v1'
$env:OPENAI_API_KEY = '<LOCAL_GATEWAY_PROXY_TOKEN>'
```

这里的 `ANTHROPIC_API_KEY` 与 `OPENAI_API_KEY` 是访问本地网关的代理 Token，不是上游真实 API Key。上游真实 Key 应在 Dashboard 的 Provider 配置中保存，或使用 `GATEWAY_UPSTREAM_*` 环境变量注入。

## 主要 API

所有管理 API 均应携带 `x-admin-token: <LOCAL_GATEWAY_ADMIN_TOKEN>`。代理 API 携带 `x-api-key` 或 `Authorization: Bearer <LOCAL_GATEWAY_PROXY_TOKEN>`。

| 分组 | 端点 | 说明 |
|---|---|---|
| 代理 | `/v1/messages` | Anthropic Messages API 兼容代理。 |
| 代理 | `/v1/chat/completions` | OpenAI-compatible Chat Completions 代理。 |
| 代理 | `/v1/*` | 通用透明代理入口。 |
| 健康 | `GET /api/health` | 网关健康状态。 |
| Provider | `GET/POST /api/providers` | 列出或创建 Provider。 |
| Provider | `PATCH/DELETE /api/providers/:id` | 更新或删除 Provider。 |
| Provider | `POST /api/providers/:id/health` | 检查单个 Provider。 |
| Provider | `POST /api/providers/:id/default` | 设为该类型默认 Provider。 |
| Provider | `DELETE /api/providers/:id/models` | 清除 Provider 模型缓存。 |
| 模型 | `GET/POST /api/aliases` | 管理模型别名。 |
| 模型 | `GET/POST /api/costs` | 管理模型成本和模型预算。 |
| 模型 | `POST /api/models/refresh` | 刷新模型缓存，可传 `?force=1`。 |
| 客户端 | `GET/POST /api/clients` | 列出或创建独立客户端凭据。 |
| 租户 | `GET/POST /api/tenants` | 列出或创建租户。 |
| 设置 | `GET/PATCH /api/settings` | 获取或更新网关设置。 |
| 数据 | `GET /api/usage` | Token、成本和聚合使用量。 |
| 数据 | `GET /api/logs` | 筛选和分页查询近期日志。 |
| 数据 | `GET /api/logs/archive` | 查询 SQLite 日志归档。 |
| 指标 | `GET /api/metrics/latency` | 端点延迟聚合。 |
| 路由 | `POST /api/routing/simulate` | 路由模拟，不发起推理。 |
| 配置 | `GET/POST /api/config` | 脱敏导出、普通导入、加密备份导入导出。 |
| 审计 | `GET /api/audit` | 查询审计事件。 |
| 告警 | `POST /api/alerts/test` | 发送测试告警。 |

## 图标资源说明

图标需求与文件位置请见 [docs/icons.md](docs/icons.md)。当前 Tauri 配置使用 `src-tauri/icons/` 内的占位图标；发版前应按该文档替换为正式品牌图标。

简要结论：

- 必需的 Windows 安装包图标：`icon.ico`。
- 必需的桌面/系统托盘图标：`icon.png`，推荐 256×256 PNG。
- Tauri 打包清单使用：`32x32.png`、`128x128.png`、`icon.png` 与 `icon.icns`。

## 桌面端与 Windows 发版

本地只做 Web 开发时：

```bash
npm run dev
```

本机安装 Rust、WebView2 和 Tauri CLI 后，可选执行：

```bash
npm run tauri:dev
npm run tauri:build
```

推荐的 Windows 发版方式是 GitHub Actions：推送 `v*` tag 后，工作流在 `windows-latest` 构建 NSIS 与 MSI 安装包并创建 GitHub Release。详细步骤见：

- [docs/release.md](docs/release.md)
- [certificates/README.md](certificates/README.md)
- [docs/tauri.md](docs/tauri.md)

本地创建版本 tag：

```bash
bash scripts/release.sh 0.1.0 --notes "Release notes"
```

该脚本默认不推送；确认后再手动执行 `git push` 和 `git push origin v0.1.0`。

## 数据文件与备份

运行时数据默认位于 `data/`：

| 文件 | 用途 |
|---|---|
| `data/gateway.db` | Drizzle/libsql 配置主存储。 |
| `data/gateway-state.json` | 兼容回退状态和短期日志。 |
| `data/gateway-config.snapshot.json` | 配置快照。 |
| `data/gateway-logs.sqlite` | 可选的请求日志归档。 |

备份时优先使用 Dashboard 的加密备份导出。普通配置导出不含明文 Provider Key，适用于分享配置结构；加密备份可恢复 Key，必须妥善保护口令和导出文件。

## 安全建议

1. 生产或共享环境必须替换示例 Token 与 `GATEWAY_KEY_ENCRYPTION_SECRET`。
2. 使用长随机值，并将代理 Token 与管理 Token 设置为不同的值。
3. 不要暴露管理端口到不受控公网；若必须对外提供服务，应在反向代理、网络 ACL、TLS 和身份认证层面增加额外保护。
4. 不要在日志、Issue、截图、配置导出或 Git 历史中披露真实上游 API Key。
5. 变更加密密钥前先导出并验证可恢复的备份；变更后重新保存 Provider Key。
6. 将月度预算和客户端/租户配额设置为符合实际风险承受能力的值。
7. 对 webhook URL 与告警接收方进行访问控制，避免把运行信息发送到不可信端点。

## 开发命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 在 13500 端口启动 Next.js 开发服务器。 |
| `npm run build` | 生成生产构建。 |
| `npm run start` | 在 13500 端口启动生产服务器。 |
| `npm run typecheck` | 运行 TypeScript 类型检查。 |
| `npm run verify` | 依次运行类型检查和生产构建。 |
| `npm run tauri:dev` | 启动 Tauri 开发模式，需要本机前置依赖。 |
| `npm run tauri:build` | 构建 Tauri 包，需要本机前置依赖。 |
| `npm run release:tag -- 0.1.0` | 统一版本并创建本地 annotated tag。 |

## 许可证与贡献

本项目按 [MIT License](LICENSE) 授权。欢迎通过 Issue 或 Pull Request 提交问题和改进；请勿在提交、日志、截图或 Issue 中包含真实 Token、上游 API Key、证书或其他凭据。
