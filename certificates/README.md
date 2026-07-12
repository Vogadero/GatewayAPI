# Windows 代码签名证书

本目录只存放代码签名流程说明，**不得**提交真实 `.pfx`、`.p12`、私钥、证书密码、Base64 编码证书或任何可恢复凭据。

## 目的

Windows Authenticode 签名可帮助用户确认安装包自签名后未被修改，并减少未签名安装包触发 SmartScreen 警告的概率。它不是恶意软件扫描、依赖审查、哈希校验或发布测试的替代方案。

## GitHub Actions Secrets

发布工作流可按以下约定读取签名材料：

| Secret | 内容 |
|---|---|
| `WINDOWS_CERTIFICATE` | PFX/PKCS#12 证书文件的 Base64 编码内容。 |
| `WINDOWS_CERTIFICATE_PASSWORD` | 证书私钥密码。 |

仅将 Secrets 配置在受保护的仓库或组织环境中，并限制哪些分支、tag 和维护者可以触发可访问这些 Secrets 的 workflow。

## 配置步骤

1. 从受信任的证书颁发机构取得适合 Windows Authenticode 的代码签名证书。
2. 按 CA 要求保护证书与私钥；如使用硬件 token 或云签名服务，按服务商的 CI 集成方案配置，不要导出不可控的私钥副本。
3. 如证书以 PFX 文件提供，在安全环境中将其 Base64 编码。
4. 在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中创建 `WINDOWS_CERTIFICATE` 与 `WINDOWS_CERTIFICATE_PASSWORD`。
5. 检查 [`.github/workflows/release.yml`](../.github/workflows/release.yml) 是否已引用这些 Secret，并确认签名步骤在未配置 Secret 时安全跳过。
6. 用非生产版本 tag 验证 workflow，并通过 Windows 文件属性或 `signtool verify` 检查签名。

PowerShell 仅用于在受控环境产生可粘贴到 Secret 的 Base64 文本：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('.\codesign.pfx'))
```

不要将命令输出保存到终端日志、聊天记录、截图或版本控制文件。

## 验证

在 Windows 机器下载 release 资产后，可使用 Windows SDK 提供的 `signtool`：

```powershell
signtool verify /pa /v '.\CC Gateway Lite_0.1.0_x64-setup.exe'
signtool verify /pa /v '.\CC Gateway Lite_0.1.0_x64_en-US.msi'
```

同时核验 release 附带的 SHA-256：

```powershell
Get-FileHash '.\CC Gateway Lite_0.1.0_x64-setup.exe' -Algorithm SHA256
```

## 证书轮换与事故处理

- 在证书到期前完成新证书测试并更新 GitHub Secrets。
- 证书疑似泄露时，立即撤销或吊销受影响证书，删除或轮换相关 Secrets，并评估已发布版本。
- 不要重写已发布 tag；通过新的 patch release 发布修复或重新签名的安装包。
- 在 release notes 中清楚说明用户需要采取的升级或重新下载操作。
