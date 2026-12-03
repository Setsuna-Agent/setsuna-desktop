# 在本机运行和修改 Setsuna Desktop

完整开发环境会打开一个 Electron 窗口，同时在本机启动 Agent 运行时。只体验发布版可以直接[下载安装包](../../README.zh-CN.md#下载)。

## 准备工具

两种平台都需要 Git、Node.js `>=22.19.0` 和仓库指定的 pnpm `7.33.7`。原生模块的准备方式取决于开发机系统。

### macOS

使用 macOS 14 或更高版本，安装 Xcode Command Line Tools（`xcode-select --install`）。运行 `xcrun swiftc --version` 可以确认 Swift 编译器已可用。启动开发版时会为当前架构编译桌面控制助手，之后可复用缓存。[原生助手](../../native/computer-use-macos/README.md)

### Windows x64

1. 安装 Visual Studio 的「使用 C++ 的桌面开发」工作负载，包含 MSVC x64/x86 构建工具和 Windows SDK。[Rust 的 MSVC 环境说明](https://rust-lang.github.io/rustup/installation/windows-msvc.html)
2. 安装 Windows x64 版 Rust，选择 MSVC 工具链。重新打开终端，确认 `rustc --version` 和 `cargo --version` 均达到 1.85 或以上。[Rust 安装程序](https://rust-lang.org/tools/install/)
3. 运行 `rustup target add x86_64-pc-windows-msvc`。首次启动会编译 Windows 沙箱，期间可能需要下载 Cargo 依赖。后续启动仍会调用 Cargo 检查产物。

如果报 `spawn cargo ENOENT`，确认终端或 IDE 的 PATH 包含 `%USERPROFILE%\.cargo\bin`，重启终端或 IDE。如果找不到 `link.exe` 或 SDK 库，回到 Visual Studio Installer 检查 C++ 工作负载。

## 开发启动

获取源码。已经检出仓库时，直接进入仓库根目录。

```sh
git clone https://github.com/Setsuna-Agent/setsuna-desktop.git
cd setsuna-desktop
```

在仓库根目录运行 `pnpm --version`，应输出 `7.33.7`。如果找不到 pnpm 或版本不符，本机有 Corepack 时可执行 `corepack enable pnpm` 后重新检查，让它读取仓库的 `packageManager`。没有 Corepack 时，可用 Node 自带的 npm 安装工具本身（`npm install --global pnpm@7.33.7`）。

确认版本后，安装依赖并启动。

```sh
pnpm install
pnpm dev
```

Vite 提供界面资源，Electron 启动桌面窗口和 runtime。看到工作台后就可以新建对话。尚未配置模型时会得到内置测试应答；要使用实际供应商，按[第一次项目对话](../first-conversation.md)配置。

命令 `pnpm dev:renderer` 只启动界面开发服务器。需要聊天、本机文件或系统窗口时，使用完整的 `dev` 命令。

## 保存代码后什么时候生效

| 改了哪里 | 会发生什么 |
| --- | --- |
| Renderer 的 React 或样式 | Vite 热更新当前界面。 |
| Runtime 或它的 worker | 开发器重启 runtime，保留窗口并从上次事件序号续接。正在执行的轮次会取消。 |
| Main 或 preload | 开发版 Electron 重启。先保存窗口里正在编辑的内容。 |
| 共享契约或跨进程 Feature | 按实际发生变化的构建产物应用以上规则。 |
| Swift、Rust 原生代码，或新建、改名的 workspace 包 | 重新运行开发启动命令。 |

编译失败时查看启动终端，修正 TypeScript 后保存即可重试。macOS 的开发通知需要签名的开发应用，首次准备在后台进行；终端提示完成后重启 Electron，再按系统提示授权通知。[开发启动细节](build-and-release.md#scriptsstart-electron-devts)

新增或改名 Feature 包后，要重新启动开发器，让 Vite、Vitest 和后台开发构建发现新的包目录。应用是否加载它取决于对应进程的注册。[源码别名](../../scripts/feature-package-aliases.ts) · [Feature 组装](../architecture/feature-composition.md)

## 按改动选择验证

- **文档**：核对本地链接、示例和锚点，运行 `git diff --check`。
- **业务行为**：先运行直接覆盖该行为的现有测试；更改契约或跨包调用时加 `pnpm typecheck`。修改测试前先读[测试编写规范](writing-tests.md)，定向命令见[测试与验证](testing.md)。
- **包边界或构建图**：运行 `pnpm check:architecture`。打包、原生依赖与发布检查见[构建与发布](build-and-release.md)。

提交格式和 PR 约定见[贡献指南](../../CONTRIBUTING.md)。
