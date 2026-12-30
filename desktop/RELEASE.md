# 发布说明（阶段 4 · 发布准备）

## 1. 版本号
- 唯一来源：`package.json` 的 `version`（当前 `0.2.0`）。发新版前改这里，再构建。
- 自动校验项：安装包文件名 `dist/自我PUA督学-Setup-<ver>.exe`、`latest.yml` 的 `version`、应用内「设置 → 更新与关于」版本号、exe 文件版本信息（ProductVersion / FileVersion）应一致。

## 2. 构建安装包
```powershell
cd desktop
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://cdn.npmmirror.com/binaries/electron-builder-binaries/"
# 如 dist 下已有旧产物，先清理（否则 electron-builder 覆盖旧目录可能失败）：
cmd /c rmdir /s /q dist
npm run dist
```
产物（`desktop/dist/`）：
- `自我PUA督学-Setup-<ver>.exe`（per-user NSIS 安装包）
- `自我PUA督学-Setup-<ver>.exe.blockmap`
- `latest.yml`（由 `scripts/make-feed.js` 生成，generic 更新源清单）
- `win-unpacked/`（未压缩目录，调试用）

## 3. 更新源

### 方案 A：GitHub Releases（应用内置更新源，推荐）
```powershell
$env:GH_TOKEN="<GitHub Personal Access Token，需 repo 写权限>"
node scripts/publish-github.js <owner>/<repo>
```
- 构建时写入内置更新源（`resources/app-update.yml`：provider=github、owner、repo），创建 Release 并上传安装包、blockmap、latest.yml。
- 用户无需填写更新源地址；`设置 → 更新与关于 → 检查更新` 即可发现新版本并后台下载，完成后点「重启并安装」。
- 只想先生成带 GitHub 更新源的安装包、暂不上传：`node scripts/publish-github.js <owner>/<repo> --build-only`。
- 发布前需把代码推到同一个 GitHub 仓库（`package.json` 无需 `repository` 字段，owner/repo 由脚本参数传入）。

### 方案 B：任意 HTTPS 静态目录（手动上传）
1. 把 `dist/` 下的安装包、`.blockmap`、`latest.yml` 三个文件上传到同一目录（如对象存储/CDN 的 `https://example.com/spua/`）。
2. 用户在「设置 → 更新与关于 → 更新源地址」填入该目录地址并保存，再点「检查更新」。
3. 每次发版重新上传这三个文件即可；未配置更新源时界面会提示「手动下载新安装包覆盖安装」。

## 4. 代码签名（当前未启用，证书到位后按此执行）
- 在构建环境设置 `CSC_LINK`（.pfx 路径或 base64）与 `CSC_KEY_PASSWORD`，重新执行 `npm run dist`，electron-builder 会自动签名主程序、卸载器与安装包。
- 验证：`Get-AuthenticodeSignature dist\自我PUA督学-Setup-<ver>.exe`、`Get-AuthenticodeSignature dist\win-unpacked\自我PUA督学.exe` 应为 `Valid`，且签名者与证书主题一致。
- SmartScreen：未签名或新证书签名的安装包首次运行会出现「Windows 已保护你的电脑」提示；EV 代码签名证书可即时获得信誉，OV/普通证书需要发布后累积下载信誉。发布说明中建议用户核对文件来源与 SHA-512。
- 未签名时 `设置 → 更新与关于`、日志、安装/卸载功能均不受影响。

## 5. 更新检查日志与隐私
- 日志位于 `%APPDATA%\自我PUA督学\logs\main.log`（超过 5MB 轮转，保留 3 份）。
- 日志仅记录事件摘要（启动、窗口、更新检查、设置变更等），不记录 API Key、完整对话内容；API Key 仅以系统 DPAPI 加密存于 `secret.bin`，界面仅显示掩码。
- 用户数据：`%APPDATA%\自我PUA督学\`（`config.json`、`data\state.json` 及每日最多 3 份备份、`secret.bin`、`logs\`）；卸载默认保留，卸载向导中可选择同时删除。

## 6. 发布前核对清单
- [ ] `package.json` 版本号已递增，四处版本显示一致（见 §1）
- [ ] `npm run dist` 成功，`dist/` 下四个产物齐全，`latest.yml` 的 sha512/size 与安装包一致（`scripts/make-feed.js` 自动计算）
- [ ] 快速验收：安装 → 首启引导 → 配置模型测试连接 → 提交反馈写 Obsidian 台账 → 悬浮球/托盘 → 卸载保留/清除数据
- [ ] 更新验收：用旧版本安装包 + 新版本更新源（GitHub Release 或本地静态目录）验证 检查更新 → 下载 → 重启并安装
- [ ] 签名（如有证书）：`Get-AuthenticodeSignature` 为 Valid；否则在发布说明中注明未签名
- [ ] 确认日志/配置/状态文件不含明文 Key（可用哨兵 Key 测试，见 `_stage4-test.js`）
