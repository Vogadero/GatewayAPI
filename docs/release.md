# Windows 发版流程

本项目通过 GitHub Actions 在 `windows-latest` 环境构建 Tauri Windows 安装包。工作流定义为 [`.github/workflows/release.yml`](../.github/workflows/release.yml)。

> 当前仓库默认配置为在推送 `v*` tag 时自动创建 GitHub Release 并上传资产。请只在完成审核、测试和版本确认后推送 tag。

## 发版前检查

在创建 tag 前，本地完成以下检查：

```bash
npm ci
npm run verify
```

还应确认：

- `README.md`、`README.en.md`、变更说明和版本号准确。
- `.env.local`、真实 Token、上游 API Key、PFX 证书、备份文件和本地 `data/` 未被提交。
- Provider Key、管理 Token、代理 Token 和 webhook URL 不出现在日志、截图或发布说明中。
- Tauri 图标已替换为正式资源，具体见 [icons.md](icons.md)。
- `package.json`、`package-lock.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 的版本保持同步。

## 创建版本 tag

仓库提供统一版本脚本。以下命令会更新相关版本、创建提交并建立本地 annotated tag：

```bash
bash scripts/release.sh 0.1.0 --notes "Release notes"
```

先审阅本地状态与 tag：

```bash
git status
git log -1 --oneline
git tag -n99 v0.1.0
```

确认无误后再推送：

```bash
git push
git push origin v0.1.0
```

推送 `v0.1.0` 会触发 release workflow。工作流将：

1. checkout tag 对应的源码；
2. 设置 Node.js 22、Rust stable 和 Windows C++ 构建工具；
3. 使用 `npm ci` 安装依赖；
4. 运行 `npm run verify`；
5. 执行 Tauri build，生成 NSIS 和 MSI bundle；
6. 创建 GitHub Release，并上传 `.exe`、`.msi` 及其 SHA-256 校验文件。

## Release 资产

预期资产包括：

- `CC Gateway Lite_<version>_x64-setup.exe`：NSIS 安装程序。
- `CC Gateway Lite_<version>_x64_en-US.msi`：MSI 安装程序。
- 与每个安装包同名的 `.sha256` 文件。

发布后应从 GitHub Release 下载资产，并在干净 Windows 测试机验证：

1. 计算并核对 SHA-256；
2. 安装 NSIS 包；
3. 安装 MSI 包；
4. 启动应用并确认窗口、托盘图标和 Dashboard 可用；
5. 添加一个测试 Provider，执行健康检查；
6. 发起 Anthropic 与 OpenAI-compatible 的最小请求；
7. 验证日志、用量、成本与诊断数据；
8. 执行卸载，确认预期的数据保留或删除行为。

Windows PowerShell 校验示例：

```powershell
Get-FileHash '.\CC Gateway Lite_0.1.0_x64-setup.exe' -Algorithm SHA256
```

## Windows 代码签名（可选）

如具备 Authenticode 代码签名证书，可使用 GitHub Actions Secrets 启用签名。配置方式见 [`certificates/README.md`](../certificates/README.md)。

注意：

- 未签名安装包可能显示 Windows SmartScreen 警告。
- 代码签名能证明安装包在签名后未被篡改，但不能替代 SHA-256 校验、依赖审查或安全测试。
- 不要将 `.pfx`、私钥密码或解码后的证书文件提交进仓库。

## 失败排查

| 现象 | 首先检查 |
|---|---|
| `npm ci` 失败 | lockfile 与 `package.json` 是否同步，Node 版本是否为 22。 |
| `npm run verify` 失败 | 先在本地复现并修复 TypeScript 或 Next.js build 错误。 |
| Tauri build 失败 | 图标路径、Rust toolchain、Windows C++ Build Tools、WebView2 依赖。 |
| Release 未创建 | tag 是否匹配 `v*`，Actions 是否有 `contents: write` 权限，仓库是否允许工作流创建 release。 |
| 只有一种安装包 | 检查 Tauri bundle target、CI 日志和 Windows runner 的打包步骤。 |
| 安装器触发 SmartScreen | 确认是否已配置有效代码签名；没有签名时按正常预期处理。 |

## 回滚与修复版本

不要移动或强制覆盖已经发布的 tag。若发现问题：

1. 停止分发有问题的安装包；
2. 在 GitHub Release 页面明确标记已知问题，必要时撤回资产；
3. 修复源代码并重新执行验证；
4. 使用新的 patch 版本创建新 tag，例如 `v0.1.1`；
5. 发布新的安装包和校验值；
6. 在 release notes 中说明受影响版本、影响范围与升级建议。
