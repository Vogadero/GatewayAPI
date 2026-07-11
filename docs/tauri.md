# Tauri 桌面壳

## 已就绪

- `icons/` 占位 PNG（可替换为正式品牌图）
- `ui/index.html` 作为打包静态入口（说明页；业务 Dashboard 仍走 Node 端口）
- tray-icon + 托盘菜单（打开面板 / 退出）
- `lib.rs` + `main.rs`（Tauri 2 布局，供 CI 打包）
- `npm run tauri:dev` / `tauri:build`
- **推荐发版路径**：GitHub Actions（见 `docs/release.md`），本机无需装 Rust

## 本机可选

1. 安装 Rust 与 WebView2
2. `npm i -D @tauri-apps/cli`
3. `npm run tauri:dev`

## GitHub 自动打包

推送 tag `v*` 后，`.github/workflows/release.yml` 会在 `windows-latest` 上构建 NSIS/MSI 并创建 Release。
证书与 Secrets 说明：`certificates/README.md`。

## 说明

- 网关 API 与 Dashboard 仍由 `npm run start` / `npm run dev` 提供。
- 桌面壳负责托盘与窗口；安装包不替代 Node 运行时。
- 仅本机 Web 使用时继续 `npm run dev` 即可。
