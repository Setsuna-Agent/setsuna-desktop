<p align="center">
  <img src="assets/build/icon.png" width="96" alt="Setsuna Desktop 标志">
</p>

<h1 align="center">Setsuna Desktop</h1>

<p align="center">
  开源的桌面 AI 编程助手，支持 macOS 和 Windows。
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文
</p>

<p align="center">
  <a href="https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest">下载</a>
  · <a href="docs/README.md">文档</a>
  · <a href="CONTRIBUTING.md">参与贡献</a>
  · <a href="https://github.com/Setsuna-Agent/setsuna-desktop/issues">问题反馈</a>
</p>

<p align="center">
  <a href="https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/Setsuna-Agent/setsuna-desktop?display_name=tag&amp;sort=semver"></a>
  <a href="LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-black.svg"></a>
  <img alt="支持 macOS 和 Windows" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-black.svg">
</p>

<p align="center">
  <a href="assets/readme/setsuna-home.png"><img src="assets/readme/setsuna-home.png" alt="在 Setsuna Desktop 中发起新任务" width="960"></a>
</p>

## 产品界面

### 编程工作区

<p align="center">
  <a href="assets/readme/chat-review.png"><img src="assets/readme/chat-review.png" alt="Setsuna Desktop 对话、代码审查与集成终端工作区" width="960"></a>
</p>

### AI 设计

和 AI 一起搭建可编辑的设计稿，选中图层后继续调整布局和样式。支持复用组件和变量、预览原型交互，以及将选中的图层导出为 HTML、SVG 或 PNG。

<p align="center">
  <a href="assets/readme/design-canvas.webp"><img src="assets/readme/design-canvas.webp" alt="Setsuna Desktop 设计画布，展示 AI 对话、选中的后台看板和属性面板" width="960"></a>
</p>

### Pull Request

<p align="center">
  <a href="assets/readme/pull-requests.png"><img src="assets/readme/pull-requests.png" alt="浏览 Pull Request 并审查代码变更" width="960"></a>
</p>

### 自动化

<p align="center">
  <a href="assets/readme/automations.png"><img src="assets/readme/automations.png" alt="在 Setsuna Desktop 中创建定时任务" width="960"></a>
</p>

### 插件

<p align="center">
  <a href="assets/readme/plugins.png"><img src="assets/readme/plugins.png" alt="发现和管理插件" width="960"></a>
</p>

### 内置应用构建器

<p align="center">
  <a href="assets/readme/app-builder.png"><img src="assets/readme/app-builder.png" alt="从模板或想法创建内置应用" width="960"></a>
</p>

## 下载

在 [GitHub Releases](https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest) 下载最新版本。

| 平台 | 安装包 |
| --- | --- |
| macOS Apple Silicon | DMG |
| macOS Intel | DMG |
| Windows x64 | EXE |

从 **v0.4.0** 起，macOS 版已完成开发者签名和 Apple 公证。下载并打开 DMG，将 Setsuna Desktop 拖入「应用程序」即可安装。

如果你在 Mac 上使用的是 v0.3.x 或更早版本，请先退出应用，再用新版 DMG 安装一次。之后就可以在应用内下载更新，点击「重启安装」完成升级。

打开应用后，添加模型服务、关联一个本机项目，再让 AI 读取其中的 README。[完成第一次项目对话](docs/first-conversation.md)

## 从源码运行

需要 Git、Node.js `>=22.19.0` 和 pnpm `7.33.7`。macOS 开发需要 macOS 14+ 和 Xcode Command Line Tools，用于编译桌面控制助手。Windows 还需要 Rust 和 C++ 构建工具。[macOS 开发环境](docs/development/README.md#macos) · [Windows 开发环境](docs/development/README.md#windows-x64)

安装依赖前，在仓库根目录运行 `pnpm --version`，应显示 `7.33.7`。缺少 pnpm 时，按[开发启动](docs/development/README.md#开发启动)里的步骤准备。

```bash
git clone https://github.com/Setsuna-Agent/setsuna-desktop.git
cd setsuna-desktop
pnpm install
pnpm dev
```

测试、构建和常见问题见[开发文档](docs/development/README.md)。

## 参与贡献

Bug 和功能建议可以提到 [Issues](https://github.com/Setsuna-Agent/setsuna-desktop/issues)。代码贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题见 [SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE)
