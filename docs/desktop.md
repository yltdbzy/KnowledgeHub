# 桌面客户端（Windows exe）

把 KnowledgeHub 打包成 Windows 桌面程序，双击即可使用，不依赖浏览器窗口，也不用单独开终端跑 dev server。

## 1. 实现方式

用 Electron 做壳，安装包内自带 Chromium，**不依赖 WebView2**。

关键设计：主进程启动一个只监听 `127.0.0.1` 的静态服务器托管 `dist`，窗口再指向它。
这样 React Router 的 `BrowserRouter` 不用改成 `HashRouter`，深链接、刷新都正常，也避免了 `file://` 下跨域与相对路径的坑。

```text
desktop/
  main.cjs          主进程：本地静态服务器 + 窗口 + 外链交给系统浏览器
  package.json      含 electron-builder 配置（便携版 + 安装版）
  build/icon.ico    应用图标（由 public/favicon.png 生成）
```

## 2. 打包

在仓库根目录执行：

```bash
npm run app:build
```

它会依次做三件事：构建前端 `dist` → 安装 `desktop/` 的依赖 → 调 electron-builder 出包。
首次执行会下载 Electron（约 100 MB）与 NSIS 打包工具，耗时 3–10 分钟，之后再打很快。

产物：

```text
desktop/release/KnowledgeHub-便携版.exe    # 单文件，双击即用，免安装
desktop/release/KnowledgeHub-安装版.exe    # 标准安装程序，可选安装目录
```

体积约 100–130 MB，主要来自内置 Chromium；这是 Electron 的固有成本。

## 3. 国内网络加速

默认从 GitHub 下载 Electron 二进制，国内可能很慢。执行前设置镜像：

```powershell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm run app:build
```

如果报 `EPERM ... electron\Cache`，说明缓存目录没权限，改用工作目录做缓存：

```powershell
$env:ELECTRON_CACHE="D:\Project\_cache\electron"
$env:ELECTRON_BUILDER_CACHE="D:\Project\_cache\eb"
```

## 4. 使用时的注意事项

1. **数据仍然在 Supabase 云端**，桌面端只是换个外壳，账号、文章、评论完全共用；在公司电脑和家里电脑登录同一账号看到的是同一份数据。
2. 首次打开会自动跳到登录页，注册/登录逻辑与网页版一致。
3. 站外链接（比如文章里的外链）用系统默认浏览器打开，不会在应用内开新窗口。
4. 升级时重新 `npm run app:build`，把新的便携版 exe 覆盖旧的即可，本地无状态需要迁移。

## 5. 已知限制

- 只能跑 Windows；macOS 需在 mac 上出包（改 `electron-builder --mac`），Linux 同理。
- 应用内不做自动更新（自动更新需要代码签名与发布通道），升级靠手动替换 exe。
- 未做代码签名，Windows SmartScreen 首次运行会提示「未知发布者」，点「更多信息 → 仍要运行」即可。
