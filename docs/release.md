# 发版与 GitHub Actions 打包

本仓库支持**不在本机安装 Rust/WebView2**，通过 GitHub Actions 在 Windows runner 上打包 Tauri 安装包，并自动创建 GitHub Release、写入 release notes。

## 已添加的文件

| 路径 | 作用 |
|------|------|
| `.github/workflows/release.yml` | tag `v*` 或手动触发：构建 Windows 产物 + Release |
| `.github/workflows/ci.yml` | PR/push：`npm run verify` |
| `scripts/release.sh` | 本地 bump 版本、生成 notes、打 annotated tag |
| `certificates/README.md` | 代码签名证书与 Secrets 说明 |
| `certificates/windows-codesign.pfx.example` | 证书占位示例（非真实证书） |

## 一次性准备（你稍后上传到 GitHub 时）

1. 在 GitHub 新建仓库（private/public 均可）。
2. 本机（当前目录已 `git init` 后）：

```bash
git remote add origin git@github.com:<your-user>/GatewayAPI.git
git push -u origin main
```

3. （可选）配置代码签名 Secrets：见 `certificates/README.md`  
   - `WINDOWS_CERTIFICATE`：PFX 的 Base64  
   - `WINDOWS_CERTIFICATE_PASSWORD`：PFX 密码  

不配置证书也可以发版，安装时可能触发 SmartScreen 提示。

4. 确保 GitHub Actions 权限：仓库 **Settings → Actions → General → Workflow permissions** 允许 **Read and write**（创建 Release 需要）。

## 日常发版流程

### 方式 A：脚本打 tag（推荐）

在 Git Bash / WSL：

```bash
# 工作区干净后
bash scripts/release.sh 0.1.0 --notes "首个 CI 自动 Windows 包"

# 确认后再推送（会触发 release.yml）
git push -u origin HEAD
git push origin v0.1.0
```

脚本会：

- 把 `package.json` / `src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` 的 version 对齐
- 提交 `chore(release): vX.Y.Z`（如有 diff）
- 创建 **annotated tag**，message 内含 commit 列表

### 方式 B：手动 tag

```bash
# 先改好版本号并 commit
git tag -a v0.1.0 -m "CC Gateway Lite v0.1.0"
git push origin v0.1.0
```

### 方式 C：Actions 手动 Run

在 GitHub **Actions → Release → Run workflow**，填写 `tag`（如 `v0.1.0`）。适合 tag 已存在但需要重跑构建。

## Release 产物

成功后，在仓库 **Releases** 页应看到：

- 标题：`CC Gateway Lite vX.Y.Z`
- 正文：安装说明 + commits 摘要（workflow 内嵌模板；annotated tag 的 message 也会出现在 tag 页）
- 附件：Windows `.msi` / `.exe`（由 `tauri-apps/tauri-action` 上传）

## 本地不打包

`src-tauri/tauri.conf.json` 中 `bundle.active` 默认可为 `false`，避免本机误跑完整打包。  
**CI 发版时** workflow 会临时把 `bundle.active` 设为 `true` 再构建。

## 故障排查

| 现象 | 处理 |
|------|------|
| Release 无附件 | 打开对应 workflow 日志，查看 `src-tauri` / tauri-action 错误 |
| `contents: write` 失败 | 打开 Workflow permissions 写权限 |
| 签名失败 | 检查 `WINDOWS_CERTIFICATE` 是否为完整 Base64、密码是否正确 |
| 版本不一致 | 使用 `scripts/release.sh` 统一 bump |

## 与本机的关系

- 开发：`npm run dev` 即可，无需 Tauri。
- 发版：只推 tag，由 GitHub Actions 产出安装包。
