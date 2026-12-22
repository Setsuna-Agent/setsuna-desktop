# 仓库命令速查

所有命令都在仓库根目录运行，定义见[根 package.json](../../package.json)。先按[开发环境与启动](README.md)准备本机工具和依赖。macOS 终端和 Windows PowerShell 都能使用下表中的命令。若 PATH 上的 pnpm 版本不符，可以用 `corepack pnpm@7.33.7` 代替命令开头的 `pnpm`。

[安装与启动](#安装与启动) · [检查与测试](#选择检查范围) · [编译应用](#编译应用) · [原生组件](#原生组件) · [基准与评测](#基准与评测) · [资源更新](#更新随包资源) · [打包与发布](#打包与发布)

## 安装与启动

| 命令 | 什么时候用 | 实际执行 |
| --- | --- | --- |
| `pnpm install` | 首次检出或依赖变化后 | 安装工作区依赖，自动执行 `postinstall`，准备 [Electron](../../scripts/prepare-electron.mjs) 和 [PTY](../../scripts/prepare-node-pty.mjs)。 |
| `pnpm dev` | 日常开发 | 并行管理界面开发服务器和桌面进程，等待端口 5174 可用后启动 Electron。 |
| `pnpm dev:renderer` | 单独检查 Vite 服务 | 只启动[界面开发服务器](../../vite.config.ts)，没有主进程提供的本机能力。 |
| `pnpm dev:electron` | 已单独启动界面服务 | 准备 Electron 后进入[开发启动脚本](../../scripts/start-electron-dev.ts)，构建后台入口并监听改动。 |
| `pnpm prepare:electron` | Electron 二进制缺失 | 运行与安装期相同的检查和准备步骤。 |
| `pnpm start` | 查看已有完整构建 | 准备 Electron 后运行 `electron .`。先确认主进程、运行时和界面产物均已构建。 |

## 选择检查范围

首次执行前先看[测试准备](testing.md#首次运行完整测试)。要定位一个文件，沿用原脚本和配置，把相对路径直接接在命令后面。[定向测试示例](testing.md#定向测试)

| 命令 | 范围 |
| --- | --- |
| `pnpm check:architecture` | [架构检查](../../scripts/check-architecture.mjs)及[功能包边界](../../scripts/check-feature-boundaries.mjs)。 |
| `pnpm typecheck` | 先检查架构，再按 [TypeScript 项目引用](../../tsconfig.json)执行 `tsc -b`。 |
| `pnpm lint` | 使用 [ESLint 配置](../../eslint.config.js)，警告上限为零。 |
| `pnpm test:unit` | [单元测试](../../vitest.unit.config.ts)，排除集成测试。 |
| `pnpm test:integration` | [集成测试](../../vitest.integration.config.ts)，包括真实进程、文件、存储与工具调用。 |
| `pnpm test` | 依次执行单元和集成测试。 |
| `pnpm test:all` | 使用[全量配置](../../vitest.config.ts)串行执行，适合排查并行影响。 |
| `pnpm test:release` | 先[准备 ripgrep](../../scripts/ripgrep/prepare-ripgrep.mjs)，再执行[发布平台测试](../../vitest.release.config.ts)。 |

## 编译应用

`pnpm build` 依次执行下表各步。单独构建某层前，确认它依赖的包已有所需产物。入口和输出目录见[构建与发布](build-and-release.md#构建脚本)。

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm clean` | [清理脚本](../../scripts/clean.mjs)移除根目录和包内的构建输出、TypeScript 增量状态。 |
| `pnpm build:contracts` | [共享契约](../../packages/contracts/tsconfig.build.json) |
| `pnpm build:feature-core` | [功能装配内核](../../packages/feature-core/tsconfig.build.json) |
| `pnpm build:renderer-contracts` | [界面插槽契约](../../packages/renderer-contracts/tsconfig.build.json) |
| `pnpm build:renderer-ui` | [共享控件](../../packages/renderer-ui/tsconfig.build.json) |
| `pnpm build:app-sdk` | 构建 [`@setsuna/app`](../../packages/app-sdk/package.json)，并[准备 SDK 样式与资源](../../scripts/prepare-app-sdk-assets.mjs)。 |
| `pnpm build:features` | 递归执行 [`packages/features/*`](../../packages/features/) 下各工作区包的 `build`。 |
| `pnpm build:runtime` | 编译[本地运行时包](../../packages/desktop-runtime/tsconfig.build.json)。 |
| `pnpm build:electron` | [生成桌面入口](../../scripts/build-electron.ts)，含 main、preload、截图编辑器、runtime CLI、worker 和当前平台原生助手。 |
| `pnpm build:renderer` | Vite 将工作台写入 `dist/renderer`。 |

## 原生组件

| 平台 | 命令 | 作用 |
| --- | --- | --- |
| macOS | `pnpm build:computer-use:mac` · `pnpm test:computer-use:mac` | [Swift 桌面控制助手](../../native/computer-use-macos/README.md)的构建与测试。 |
| macOS | `pnpm package:computer-use-lab:mac` | 完整构建后按[独立配置](../../electron-builder.computer-use-lab.cjs)打包测试应用。使用条件见[桌面控制验证](../features/computer-use.md#验证)。 |
| Windows x64 | `pnpm build:computer-use:windows` · `pnpm test:computer-use:windows` | 构建和测试 [Rust 输入助手](../../native/computer-use-windows/README.md)。 |
| Windows x64 | `pnpm check:computer-use:windows` · `pnpm format:computer-use:windows` | 前者运行 Clippy，后者运行 `cargo fmt`，会改写源文件。 |
| Windows x64 | `pnpm build:windows-sandbox` · `pnpm test:windows-sandbox` | [沙箱程序](../../native/windows-sandbox/README.md)的准备与 Rust 测试。 |
| Windows x64 | `pnpm prepare:windows-sandbox-curl` | [准备沙箱用 curl、证书与许可文件](../../scripts/windows-sandbox/prepare-sandbox-curl.mjs)。 |

Windows 手动截图使用单独的 C# 程序。它随 `build:electron` 编译，开发时在 Electron 启动后准备。[截图实现](../desktop/screenshots.md#代码与进程边界)

## 基准与评测

| 命令 | 观察内容 |
| --- | --- |
| `pnpm benchmark:feature-projection` | [持久事件重放](testing.md#feature-projection-冷重放基准)，比较从头读取与检查点恢复。 |
| `pnpm benchmark:large-thread` | [合成长对话](../../scripts/benchmark-large-thread.ts)的分页、文件差异、删除范围与 SSE 分片解析。 |
| `pnpm benchmark:streaming-markdown` | [模拟流式回复](../../scripts/benchmark-streaming-markdown.ts)的发布、分块和静态渲染开销。 |
| `pnpm benchmark:context-compaction` | [上下文压缩评测](testing.md#上下文压缩真实供应商评测)需要参数和已有供应商配置，**会发出真实模型请求并产生用量**。 |

## 更新随包资源

| 命令 | 影响 |
| --- | --- |
| `pnpm generate:app-icons` | [生成](../../scripts/generate-app-builder-icons.mjs) App Builder 的离线 Lucide 图标。只检查是否过期可运行 `pnpm generate:app-icons --check`。 |
| `pnpm generate:answer-catalog` | [生成器](../../scripts/generate-answer-catalog.mjs)将 JSX 示例和允许的组件属性写入 [display-in-chat](../../skills/display-in-chat/) 的中英文 Skill 正文。 |
| `pnpm sync:brand-icons` | [同步脚本](../../scripts/sync-brand-icon-catalog.mjs)访问 npm 注册表和 GitHub，按已安装版本更新[品牌目录](../../apps/desktop/renderer/src/shared/assets/provider-logos/README.md)。 |

### Windows 上图标检查报告过期

`pnpm generate:app-icons --check` 直接比较生成文本和现有 [`ui-icons.js`](../../plugins/app-builder/skills/create-plugin-in-chat/assets/ui-icons.js)。生成器会把函数源码与使用 LF 的模板拼到一起。若 Windows 检出时把文件换成 CRLF，图标内容没有变化也可能触发 `App icons are outdated`。

```sh
git ls-files --eol -- scripts/generate-app-builder-icons.mjs plugins/app-builder/skills/create-plugin-in-chat/assets/ui-icons.js
```

看到 `i/lf` 和 `w/crlf` 时，分别表示索引使用 LF、工作区使用 CRLF。先在使用 LF 的检出中复核，再判断是否需要重新生成。若仍不一致，再核对 `lucide-react` 版本、生成脚本和图标清单。无 `--check` 的生成命令会改写产物。

## 打包与发布

| 命令 | 结果 |
| --- | --- |
| `pnpm validate:release-version` | [检查版本](../../scripts/validate-release-version.mjs)。若设置了 `RELEASE_TAG`，去掉开头的 `v` 后还必须与根包版本相同。 |
| `pnpm package` | 完整构建后生成当前平台的未封装应用目录。 |
| `pnpm package:mac:arm64` · `pnpm package:mac:x64` | 为 Apple Silicon 或 Intel 生成 DMG 与更新 ZIP。 |
| `pnpm package:win:x64` | 生成 Windows x64 NSIS 安装包。 |
| `pnpm release:dry-run` | 完整构建后写入本地[发布计划](../../scripts/release-dry-run.mjs)，其中列出预期文件名。生成真实校验和需要实际安装包。 |

产物在 `release-artifacts/`。发布前按[签名与公证](build-and-release.md#macos-签名与公证)、[发布工作流](build-and-release.md#release-workflow)和[下载清单](build-and-release.md#release-下载清单)逐项核对。

[开发入口](README.md) · [文档首页](../README.md)
