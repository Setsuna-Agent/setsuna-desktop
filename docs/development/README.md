# 在本机运行和修改 Setsuna Desktop

完整开发环境会打开一个 Electron 窗口，同时在本机启动 Agent 运行时。只体验发布版可以直接[下载安装包](../../README.zh-CN.md#下载)。

| 当前任务 | 对应入口 |
| --- | --- |
| 第一次从源码运行 | 准备 [macOS](#macos) 或 [Windows x64](#windows-x64) 工具，再按[开发启动](#开发启动)操作 |
| 正在修改某个功能 | [按功能找代码](../features/README.md) · [检查影响范围](../architecture/change-map.md) · [界面设计规范](../design.md) |
| 查命令、准备测试、复现 CI | [仓库命令速查](repository-scripts.md) · [环境变量](environment.md) · [测试与验证](testing.md) · [测试编写规范](writing-tests.md) |
| 排查打包、签名、更新和发布 | [构建与发布](build-and-release.md) · [依赖补丁](../../patches/README.md) |

## 准备工具

两种平台都需要 Git、Node.js `>=22.19.0` 和仓库指定的 pnpm `7.33.7`。原生模块的准备方式取决于开发机系统。

### macOS

使用 macOS 14 或更高版本，安装 Xcode Command Line Tools（`xcode-select --install`）。运行 `xcrun swiftc --version` 可以确认 Swift 编译器已可用。启动开发版时会为当前架构编译桌面控制助手，之后可复用缓存。[原生助手](../../native/computer-use-macos/README.md)

### Windows x64

1. 安装 Visual Studio 的「使用 C++ 的桌面开发」工作负载，包含 MSVC x64/x86 构建工具和 Windows SDK。[Rust 的 MSVC 环境说明](https://rust-lang.github.io/rustup/installation/windows-msvc.html)
2. 安装 Windows x64 版 Rust，选择 MSVC 工具链。重新打开终端，确认 `rustc --version` 和 `cargo --version` 均达到 1.85 或以上。[Rust 安装程序](https://rust-lang.org/tools/install/)
3. 运行 `rustup target add x86_64-pc-windows-msvc`。首次启动会编译 Windows 沙箱，期间可能需要下载 Cargo 依赖。后续启动仍会调用 Cargo 检查产物。

如果报 `spawn cargo ENOENT`，确认终端或 IDE 的 PATH 包含 `%USERPROFILE%\.cargo\bin`，重启终端或 IDE。如果找不到 `link.exe` 或 SDK 库，回到 Visual Studio Installer 检查 C++ 工作负载。

Windows 的聊天截图另用 .NET Framework 的 C# 编译器。开发版在窗口进程启动后后台准备，完整构建会等待它完成。可以在 PowerShell 中检查[构建脚本](../../scripts/build-electron.ts)使用的路径。

```powershell
Test-Path -LiteralPath (Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe')
```

## 开发启动

获取源码。已经检出仓库时，直接进入仓库根目录。

```sh
git clone https://github.com/Setsuna-Agent/setsuna-desktop.git
cd setsuna-desktop
```

在仓库根目录运行 `node --version` 和 `pnpm --version`。pnpm 应输出 `7.33.7`。本机有 Corepack 时可执行 `corepack enable pnpm` 后重新检查，让它读取[根包](../../package.json)的 `packageManager`。如果 PATH 中的版本仍不符，可以直接运行 `corepack pnpm@7.33.7 install` 和 `corepack pnpm@7.33.7 dev`。没有 Corepack 时，可用 Node 自带的 npm 安装工具本身（`npm install --global pnpm@7.33.7`）。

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
| Main、preload 或独立截图编辑器 | 由 esbuild 重建，产物变化会让开发版 Electron 重启。先保存正在编辑的内容。 |
| 共享契约或跨进程 Feature | 按实际发生变化的构建产物应用以上规则。 |
| Swift、Rust、Windows 截图 C# 源码，或新建、改名的 workspace 包 | 重新运行开发启动命令。 |

编译失败时查看启动终端，修正 TypeScript 后保存即可重试。macOS 的开发通知需要签名的开发应用，首次准备在后台进行；终端提示完成后重启 Electron，再按系统提示授权通知。[开发启动细节](build-and-release.md#scriptsstart-electron-devts)

新增或改名 Feature 包后，要重新启动开发器，让 Vite、Vitest 和后台开发构建发现新的包目录。应用是否加载它取决于对应进程的注册。[源码别名](../../scripts/feature-package-aliases.ts) · [Feature 组装](../architecture/feature-composition.md)

## 按改动选择验证

- **文档**按[维护步骤](documentation.md#提交前核对)核对本地链接、示例和锚点，运行 `git diff --check`。
- **业务行为**：先运行直接覆盖该行为的现有测试；更改契约或跨包调用时加 `pnpm typecheck`。修改测试前先读[测试编写规范](writing-tests.md)，定向命令见[测试与验证](testing.md)。
- **包边界或构建图**：运行 `pnpm check:architecture`。打包、原生依赖与发布检查见[构建与发布](build-and-release.md)。

提交格式和 PR 约定见[贡献指南](../../CONTRIBUTING.md)。文档的放置和校验见[文档维护](documentation.md)。

[文档首页](../README.md) · [架构导读](../architecture/README.md)
