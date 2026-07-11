# 代码签名证书说明（勿提交真实证书）

本目录只放**说明与模板**。真实 `.pfx` / 私钥只通过 GitHub Secrets 注入 CI，或放在本机且已被 `.gitignore` 忽略。

## Windows 代码签名（可选）

GitHub Actions 的 Windows 打包任务支持使用 PFX 证书签名安装包。

### 1. 准备 PFX

- 从证书颁发机构购买/申请代码签名证书，导出为 `.pfx`
- 或使用自签名证书做测试（用户安装时会提示不受信任）：

```powershell
# 仅本地测试用自签名（不建议用于公开发版）
$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=CC Gateway Lite Dev" `
  -CertStoreLocation Cert:\CurrentUser\My `
  -KeyExportPolicy Exportable `
  -KeySpec Signature `
  -HashAlgorithm SHA256 `
  -NotAfter (Get-Date).AddYears(2)

$password = ConvertTo-SecureString -String "change-me" -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath .\certificates\windows-codesign.pfx -Password $password
```

### 2. 转为 Base64（供 GitHub Secret）

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\certificates\windows-codesign.pfx")) | Set-Clipboard
```

### 3. 在 GitHub 仓库配置 Secrets

| Secret 名 | 说明 |
|-----------|------|
| `WINDOWS_CERTIFICATE` | PFX 文件的 Base64 文本 |
| `WINDOWS_CERTIFICATE_PASSWORD` | 导出 PFX 时的密码 |
| `TAURI_SIGNING_PRIVATE_KEY` | （可选）Tauri updater 签名私钥 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | （可选）updater 私钥密码 |

> 不配置 Windows 证书时，Actions 仍会打包，只是产物未签名。

### 4. 本机文件布局（可选）

```text
certificates/
  README.md                 # 本文件
  windows-codesign.pfx      # 真实证书（gitignore，勿提交）
  windows-codesign.pfx.example
```

### 5. 与 Actions 的关系

`.github/workflows/release.yml` 会在 Windows runner 上：

1. 将 `WINDOWS_CERTIFICATE` 解码为临时 `cert.pfx`
2. 传给 `tauri-apps/tauri-action` 的 `certificate` / `certificatePassword` 输入
3. 任务结束后删除临时文件

## macOS / Apple 公证（预留）

若以后增加 macOS 产物，需要额外 Secrets：

- `APPLE_CERTIFICATE`
- `APPLE_CERTIFICATE_PASSWORD`
- `APPLE_SIGNING_IDENTITY`
- `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID`

当前默认发版目标以 **Windows** 为主（与本机决策一致）。
