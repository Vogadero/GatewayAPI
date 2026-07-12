# Tauri 桌面壳说明

CC Gateway Lite 使用 Tauri 2 为 Windows 提供轻量桌面壳。桌面壳负责窗口、系统托盘和安装包；Gateway API 与 Dashboard 仍是 Next.js/Node.js 服务。

## 当前实现

- 配置文件：[`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json)
- Rust 入口：[`src-tauri/src/main.rs`](../src-tauri/src/main.rs)
- 前端开发地址：`http://localhost:13500`
- 前端构建目录：`src-tauri/ui`（打包的桌面壳提示页，不是 Next.js 的 `.next` 输出）
- 打包目标：Windows NSIS 与 MSI
- 窗口标题：`CC Gateway Lite`
- 默认窗口大小：1280×860
- 系统托盘菜单：打开面板、退出

## 运行方式

仅开发 Web Dashboard：

```bash
npm run dev
```

需要桌面窗口时，先安装 Rust、WebView2 和 Tauri CLI，再执行：

```bash
npm run tauri:dev
```

构建桌面端二进制：

```bash
npm run tauri:build
```

默认配置将 `bundle.active` 设为 `false`，因此该命令用于验证桌面壳构建，不会生成安装程序。GitHub Release workflow 会在隔离的 CI 环境中启用 bundle，并生成 NSIS 与 MSI 安装包。

`tauri:dev` 会先执行 `npm run dev`，再让 Tauri 加载 `http://localhost:13500`。`tauri:build` 会执行 `npm run build`，然后将 `src-tauri/ui` 中的提示页作为桌面壳资源打包；Gateway 与 Dashboard 仍需要独立运行的 Node.js 服务。

## 本机前置条件

Windows 本机构建 Tauri 通常需要：

1. Node.js 20+ 与 npm。
2. Rust stable toolchain（包含 `cargo`）。
3. Microsoft C++ Build Tools / Visual Studio Build Tools。
4. Microsoft Edge WebView2 Runtime。
5. `@tauri-apps/cli` 项目依赖（由 `npm install` 安装）。

GitHub Actions 的 Windows release workflow 会安装或使用相应 runner 环境，见 [release.md](release.md)。

## 图标

Tauri bundle 图标与系统托盘图标来自 `src-tauri/icons/`。完整规格、当前占位资源问题和替换清单见 [icons.md](icons.md)。

不要仅替换 `.ico`：托盘、窗口和不同打包目标分别可能读取 PNG、ICO 或 ICNS 文件。所有 `bundle.icon` 路径都必须存在。

## 本地验证清单

在提交桌面端变更或发布前，至少验证：

- `npm run verify` 通过。
- `npm run tauri:dev` 能启动窗口并加载 Dashboard。
- 关闭窗口后，进程仍可从系统托盘“打开面板”恢复。
- 选择托盘“退出”后，进程退出。
- `npm run tauri:build` 能完成桌面壳构建；正式 NSIS/MSI 安装包由 GitHub Release workflow 生成。
- 安装包在干净 Windows 环境中能安装、启动和卸载。

## 已知架构限制

Tauri 当前不负责内嵌或守护 Next.js 服务进程。因此直接双击安装后的桌面应用时，需要有可访问的 Dashboard 服务地址；开发时使用本机 `npm run dev`，生产部署应按实际发布方案确保 Node.js 网关服务可用。

如果后续希望将“启动桌面应用即可启动完整网关”作为产品承诺，应单独实现并验证：Node.js sidecar 打包、服务生命周期管理、端口冲突处理、日志路径、自动更新、卸载清理与安全升级机制。不要将这些尚未实现的能力写入用户文档或 release notes。
