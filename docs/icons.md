# 图标资源需求

本项目的 Windows 桌面安装包由 Tauri 构建。图标配置位于 [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) 的 `bundle.icon`；桌面窗口与系统托盘使用 `src-tauri/icons/icon.png`。

当前 `src-tauri/icons/` 中为临时图标资源。发版前请替换为正式品牌图标，并保持下列文件名与路径，以免 Tauri 配置、托盘代码和打包脚本失效。

## 必需资源

| 文件 | 建议规格 | 用途 | 是否当前配置引用 |
|---|---|---|---:|
| `src-tauri/icons/icon.ico` | 多尺寸 Windows ICO，至少含 16、32、48、256 px | Windows 应用和安装包图标 | 是 |
| `src-tauri/icons/icon.png` | 256×256 PNG，RGBA、透明背景 | Tauri 窗口和系统托盘图标 | 是 |
| `src-tauri/icons/32x32.png` | 32×32 PNG，RGBA | Tauri bundle 图标清单 | 是 |
| `src-tauri/icons/128x128.png` | 128×128 PNG，RGBA | Tauri bundle 图标清单 | 是 |

## 建议补齐的资源

| 文件 | 建议规格 | 用途 |
|---|---|---|
| `src-tauri/icons/128x128@2x.png` | 256×256 PNG，RGBA | 高 DPI 图标资源；建议加入 `bundle.icon`。 |
| `src-tauri/icons/icon.icns` | macOS ICNS，多尺寸 | 未来支持 macOS 打包时使用。 |

## 当前占位文件问题

`src-tauri/icons/henry.w@example.net` 是一个 PNG 占位文件，但文件名错误且未被 Tauri 配置引用。它不应作为正式资源保留。

发布前应执行以下替换：

1. 删除 `henry.w@example.net`。
2. 以品牌 256×256 PNG 创建 `icon.png`。
3. 从同一主图导出 32×32、128×128、256×256（`128x128@2x.png`）PNG。
4. 生成包含常见 Windows 尺寸的 `icon.ico`。
5. 如需 macOS 构建，生成 `icon.icns`。
6. 在 [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) 的 `bundle.icon` 中补充 `icons/128x128@2x.png` 与 `icons/icon.icns`。
7. 本地运行 `npm run tauri:build`，并在干净 Windows 环境验证安装程序、开始菜单、桌面窗口和系统托盘图标。

## 设计与技术约束

- 主图应在浅色和深色背景上均保持清晰；系统托盘图标尤其需要高对比度轮廓。
- 重要图形应保留安全边距，避免在 16×16、32×32 缩小时被裁切或变得不可辨认。
- 不要把文字、邮箱地址或细小标语放入小尺寸图标。
- 使用 RGBA PNG，避免调色板色深和不透明背景导致的边缘问题。
- `.ico` 应包含多尺寸位图，不要只将单张 PNG 改扩展名。
- 图标源文件和使用权应清晰可追溯，避免将未授权第三方品牌标识打包进发布物。

## 验收清单

- [ ] `icon.ico` 包含 16、32、48、256 px 尺寸。
- [ ] `icon.png` 为 256×256 RGBA PNG。
- [ ] `32x32.png`、`128x128.png` 和 `128x128@2x.png` 均从同一主图导出。
- [ ] `henry.w@example.net` 已删除。
- [ ] `tauri.conf.json` 的图标路径全部存在且扩展名正确。
- [ ] `npm run tauri:build` 成功生成 NSIS 与 MSI bundle。
- [ ] 在 Windows 安装后，安装器、开始菜单、窗口和系统托盘均显示正确图标。
