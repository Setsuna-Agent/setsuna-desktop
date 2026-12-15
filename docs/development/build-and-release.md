# 构建与发布

从源码启动桌面应用见[本地开发](README.md)。这里说明如何查找构建产物、定位原生依赖问题，以及把同一版本的安装包交付给 macOS 和 Windows 用户。

| 要核对的阶段 | 先看 |
| --- | --- |
| 本机开发与增量重载 | [启动顺序](#scriptsstart-electron-devts) · [Vite](#vite) |
| 产物缺失或依赖解析失败 | [编译入口](#scriptsbuild-electronts) · [打包范围](#electron-builder) · [原生程序](repository-scripts.md#原生组件) |
| 提交检查与正式发布 | [CI](#ci) · [签名与公证](#macos-签名与公证) · [发布步骤](#release-workflow) |
| 安装包或更新清单异常 | [下载清单](#release-下载清单) · [客户端更新](../features/desktop-workbench.md#updater) |

## 环境

下载镜像、开发服务地址、更新开关、内置工具路径和 runtime 子进程的注入值见[环境变量与进程配置](environment.md)。打包版的资源查找顺序见[随包 ripgrep](#bundled-ripgrep)。

- Node.js `>=22.19.0`（满足 Pi runtime 与内置 `node:sqlite` 的共同要求）
- pnpm `7.33.7`（本地与 CI 一致）
- 原生依赖：`node-pty`、`@napi-rs/canvas`、`sharp`
- Electron：`43.x`，最低 `43.8.3`；根包和 Feature 中的 Electron 依赖保持一致。

内置浏览器依赖 Electron/Chromium 的证书校验与吊销数据。Electron 升级必须同步 lockfile 中各 workspace 的解析版本，并重新打包发布，系统或独立浏览器更新不能替代应用内核更新。当前版本下限包含 [eMudhra 中间 CA 私钥泄露事件](https://emudhra.we-have-a-problem.com/)的修复。

macOS 开发需要 macOS 14+ 和 Xcode Command Line Tools，见 [macOS 开发环境](README.md#macos)。Windows x64 源码开发和打包另需 Rust/Cargo `>=1.85`、`x86_64-pc-windows-msvc` 工具链、MSVC C++ 构建工具及 Windows SDK，安装和排错见 [Windows 开发环境](README.md#windows-x64)。发布版已携带编译后的原生助手，运行发布版不需要编译工具。

如果本地 pnpm 版本过高导致 lockfile 或 modules-dir 兼容问题，优先使用：

```bash
corepack pnpm@7.33.7 --version
```

CI 通过 [configure-node-gyp-python.mjs](../../scripts/configure-node-gyp-python.mjs) 为 node-gyp 选择 Python。安装依赖时，[prepare-node-pty.mjs](../../scripts/prepare-node-pty.mjs) 给 macOS 预编译的 PTY helper 补执行权限。排查架构不匹配时，先用 [runner 架构诊断](../../scripts/show-runner-architecture.mjs) 比较实际平台与目标包。

## Workspace

`pnpm-workspace.yaml` 纳入：

- `packages/*`
- `packages/features/*`

`apps/desktop` 不是独立 workspace package，根 package 脚本直接构建。

根 `package.json` 的 `pnpm.overrides` 维护间接依赖的安全版本下限。跨版本约束需要随上游升级复核。

- `@electron/get@3>global-agent` 使用兼容 `bootstrap()` 的 4.x，移除旧日志依赖链中的 `roarr` / `sprintf-js`；调整时验证 Electron 下载器的代理下载与校验和流程。
- `katex@<0.18.2` 统一到已修复 trust 限制绕过问题的 0.18.10，覆盖 Markdown 和 Mermaid 的间接依赖，并避开上游因破坏性变更而弃用的 0.18.11；调整时验证公式解析及不可信命令处理。上游版本范围覆盖安全版本后可移除对应 override。
- `minimatch@>=7 <11.0.12` 统一到 `^11.0.12`。调整时验证 Electron 文件匹配及 ESLint。
- `@openuidev/react-headless>@ag-ui/core` 使用支持 Zod 4 的 AG-UI Core，避免安装受影响的 Zod 3。OpenUI 原生支持该版本后可移除对应 override。

## 构建脚本

按目标从仓库根运行对应的 [package script](../../package.json)。

| 想得到什么 | 命令 |
| --- | --- |
| 运行开发应用，或单独调试 Vite | [开发启动](README.md#开发启动) |
| 编译完整应用，暂时无需安装包 | `pnpm build`。先清理构建产物，再按依赖顺序构建共享包、Feature、runtime、Electron 和 renderer。 |
| 只验证改动层的产物 | `pnpm build:runtime`、`pnpm build:electron` 或 `pnpm build:renderer`。独立 React 应用的 SDK 使用 `pnpm build:app-sdk`。 |
| 生成目标平台的安装包 | `pnpm package:mac:arm64`、`pnpm package:mac:x64` 或 `pnpm package:win:x64`。 |
| 核对发布资产名称、平台与校验文件 | `pnpm release:dry-run`。[下载清单](#release-下载清单) |
| 检查契约、架构或跑测试 | [测试与验证](testing.md) |

[清理脚本](../../scripts/clean.mjs)只清理仓库和包中的 `dist` 与 TypeScript 增量状态。修改目标时保持范围明确，避免递归触及工作区源码或用户数据。`pnpm prepare:electron` 单独准备 Electron，本地可用 `ELECTRON_MIRROR` 指定下载源；CI 与 Release 使用官方 GitHub 源。

## `scripts/build-electron.ts`

用 esbuild 生成：

- `dist/electron/main/index.js`：Electron main，ESM。
- `dist/electron/preload/index.cjs`：preload，CJS。
- `dist/electron/preload/startup-splash.cjs` 和 `dist/electron/preload/screenshot-editor.cjs` 分别供启动页和截图窗口使用。
- `dist/electron/screenshot/` 包含截图编辑器的页面、脚本、样式和 macOS 窗口查询脚本。Windows 还会编译[截图程序](../../native/screenshot-windows/Screenshot.cs)到该目录。
- `dist/runtime/cli.cjs`：runtime CLI，CJS。
- `dist/runtime/extension-worker-entry.js`：可执行 Plugin worker。
- `dist/runtime/plugin-app-build-worker.js`：按需执行的 Vite compiler worker。
- `dist/runtime/tool-program-worker.cjs`：运行 `run_code` 的 QuickJS worker。
- `dist/electron/design-mcp.cjs`：供外部 MCP 客户端启动的设计画布 stdio 入口。
- `dist/resources/design-libraries/`：画布随包提供的组件库 JSON。
- `dist/electron/preload/browser-extensions.cjs`：浏览器扩展的隔离 preload。

同一脚本还准备当前平台的桌面控制助手，打包时由 [before-pack.cjs](../../scripts/before-pack.cjs) 按目标架构再次准备和校验。Windows 桌面控制的 Rust 输入助手和手动截图的 C# 程序分别构建。`pnpm build:electron` 会等待这两项完成。

external：

- main external `electron`、`node-pty`、`proxy-chain`、`undici`。后两者包含 CommonJS
  依赖，不能内联到 ESM main bundle，否则 Node 内置模块调用会被转换为不可用的动态
  `require`。
- preload external `electron`。
- runtime 从安装目录加载 `node-pty`、`@napi-rs/canvas`、`sharp` 及其平台依赖。构建也将 Paper 的可选适配器 `jsdom` 标为 external，当前 Sketch 矢量转换不加载它。
- app compiler external `vite`；其 production 依赖和 esbuild/Rollup 平台二进制随应用发布，二进制放在 asarUnpack，worker 在加载 Vite 前将 ESBUILD_BINARY_PATH 指向实际解包路径。

约束：

- runtime CLI 会被 Electron main 作为子进程启动，打包路径要与 `RuntimeHost.resolvePackagedRuntimeEntry()` 一致。
- `node-pty` 需要保留原生 prebuild，不能被 asar 打坏。

## `scripts/start-electron-dev.ts`

dev 启动流程：

1. `dev:electron` 先通过 `scripts/prepare-electron.mjs` 检查二进制；缺失时显示周期进度，
   下载超时会明确失败而不是让启动命令无限等待。安装期的 root `postinstall` 也执行同一检查。
2. 复用当前 pnpm entrypoint 构建供自定义应用使用的 app-sdk 分发目录。
3. Windows x64 调用 `build:windows-sandbox` 编译并校验 Rust 沙箱程序，再通过 `prepare:windows-sandbox-curl` 准备 curl；任一步失败都会阻止 Electron 启动。
4. 准备当前平台的桌面控制助手，并用 esbuild 增量构建 main、preload、runtime CLI 及 worker。开发构建将 contracts、feature-core 和各 Feature 解析到源码。
5. macOS 只检查少量缓存元数据，有有效的 `Setsuna Desktop Dev.app` 时立即使用；
   缓存缺失或失效则立即启动原 Electron，随后后台复制、签名并注册开发应用。
   准备成功后供下一次启动或应用内计划重启使用，不中断当前窗口；Windows 继续使用原 Electron，
   main 采用独立开发 AppUserModelID，首次发送通知时才异步登记 `Setsuna Desktop Dev` 名称与 logo，
   不等待登记完成才启动桌面，也不修改 Electron 二进制。
   开发窗口显示前同步设置任务栏 AppUserModelID、ICO 与 relaunch 信息；首帧后后台准备匹配的开始菜单入口，
   保留通知激活 CLSID 并提供 Setsuna 图标，避免 Shell 仍读取 Electron 默认快捷方式的图标。
   应用内计划重启使用专用退出码原地拉起，不等待后台准备，也不结束 Vite renderer。
6. 注入：
   - `SETSUNA_DESKTOP_DEV_SERVER_URL=http://127.0.0.1:5174`
   - `SETSUNA_DESKTOP_RUNTIME_ENTRY` 指向当前检出目录下 `dist/runtime/cli.cjs` 的绝对路径。
7. Windows 在 Electron 进程启动后后台调用 `buildWindowsScreenshotHelper`。它用系统 .NET Framework 的 `csc.exe` 编译到临时文件，完成后改名为 `windows-snapshot.exe`。已有产物不早于源码时复用。失败只报告警告，开发窗口仍可工作。检查[编译器路径](README.md#windows-x64)后重启开发命令。

[开发监听器](../../scripts/watch-electron-dev.ts)按 esbuild 输入图重建受影响的入口。同批入口全部编译成功后，只要有非 sourcemap 产物改变，就通过父子进程 IPC 通知 Electron。runtime 和 worker 的改动沿用正常的子进程关闭与就绪握手，窗口内已有 SSE 订阅会续传。main、preload 或独立截图编辑器的改动复用计划重启退出码，同批改动只需重启一次 Electron。

未打包的 Electron 使用独立开发 profile，位于系统 `appData` 下的
`Setsuna Desktop Development/`。它拥有独立的数据根、Chromium session、runtime
存储和 bootstrap 实例锁，因此可以和已安装的正式版同时运行，也不会读写正式版数据。
打包应用继续使用原有目录，不受该开发隔离影响。

macOS 开发应用缓存在仓库 `.cache/electron-dev/`，系统标识为
`dev.setsuna.desktop.development`。首次启动、Electron 或应用图标变化时后台准备，
其余启动复用缓存，不重复复制、签名或系统注册。失效缓存不会用于当前进程，避免
后台替换运行中的应用。签名验证成功后才替换，系统注册成功后才写缓存标记。退出开发时取消外部命令并清理临时目录，
迟到结果不再注册或切换启动入口。应用继续从仓库加载源码构建产物，
`app.isPackaged` 仍为 `false`，不需要开发者证书或发布打包，也不修改 pnpm 中的 Electron。
准备失败只在终端报告，不阻止开发。首次或缓存失效时，当前原 Electron 实例的系统
通知可能不可用；终端提示准备完成后重启 Electron 即可使用通知应用。

第一次发送通知时，由 macOS 向用户申请通知授权。允许 `Setsuna Desktop Dev` 后可在
系统通知中心接收开发通知；如果曾拒绝，需在系统设置的「通知」中重新允许。
应用不会自行更改系统授权。

## Vite

`vite.config.ts`：

- 使用 React plugin。
- dev server 固定 `127.0.0.1:5174`。
- `base: './'` 兼容 Electron `loadFile`。
- alias：
  - `@renderer`
  - `@setsuna-desktop/contracts`
  - `@setsuna-desktop/feature-core`
  - Vite、Vitest 和后台开发构建共用 [Feature 源码别名](../../scripts/feature-package-aliases.ts)，按 `packages/features/*` 找到源码。发布构建用 pnpm workspace filter 构建这些包。应用实际启用哪些 Feature 由四个进程的组装入口决定。[Feature 组合](../architecture/feature-composition.md)
- output：`dist/renderer`。
- `emptyOutDir: false`，避免删掉 Electron/runtime 构建产物。

## Electron Builder

根 `package.json` 的 `build` 字段定义：

根 `dependencies` 只保留打包后仍从磁盘加载的 `node-pty`、`@napi-rs/canvas`、`sharp`、`proxy-chain`、`undici`、`electron-chrome-web-store`、`corepack` 和 `vite`。其余应用与 workspace 依赖在 esbuild/Vite 构建时已进入 bundle，放在根 `devDependencies`，避免 Electron Builder 再收集完整前端依赖树。新增动态 `require` 或 external 时需同步复核此边界。

- `appId`: `dev.setsuna.desktop`
- `productName`: `Setsuna Desktop`
- output：`release-artifacts`
- build resources：`assets/build`
- files：
  - `dist/**/*`
  - `package.json`
  - workspace package metadata
  - `packages/app-sdk` 的 manifest 和 `dist` 映射到 `node_modules/@setsuna/app`，保留 SDK 声明文件与样式，供独立应用复制并安装自身依赖
  - `skills/**/*`
  - `plugins/**/*`
- 发布包排除 sourcemap 和 esbuild 的重复 CLI 副本；应用编译器使用 `@esbuild` 中实际解包的目标平台二进制。构建目录保留 sourcemap 供排错。
- `asarUnpack`：
  - `dist/electron/screenshot/windows-snapshot.exe`
  - `**/node_modules/node-pty/prebuilds/**/*`
  - `**/node_modules/@esbuild/**/*`
  - `**/node_modules/@rollup/**/*`
  - `**/node_modules/@napi-rs/canvas*/**/*`
  - `**/node_modules/sharp/**/*`
  - `**/node_modules/@img/**/*`
- `extraResources`：
  - `.cache/ripgrep/${os}-${arch}` -> `resources/setsuna-path`
  - 当前平台的桌面控制助手 -> `resources/computer-use`
  - Windows 的沙箱程序 -> `resources/setsuna-sandbox`，curl 与证书/许可证 -> `resources/setsuna-path`

`after-pack.cjs` 在原生架构打包时用包内 Electron 执行 `verify-packaged-runtime.cjs`：加载原生与网络模块、读取 Corepack 和 SDK，并通过包内 Vite worker 编译真实 TypeScript/CSS 项目。验证只解析发布包中的依赖，失败会中止打包；三个 Release runner 均使用原生架构执行此检查。

macOS 的 `entitlements` 和 `entitlementsInherit` 均显式使用
`assets/build/entitlements.mac.plist`，覆盖主应用和 Electron Helpers。该文件保留
electron-builder 26 的 JIT、可执行内存与动态库权限，并增加摄像头和音频输入权限；
`mac.extendInfo` 提供对应用途说明。两者共同支持启用 Hardened Runtime 的签名应用访问媒体设备，
实际访问仍需用户授予网站权限及 macOS 系统权限。变更 entitlements 后需重新打包签名，重启开发应用不会更新正式包的权限。

### Bundled ripgrep

项目内容搜索和 Agent `search_text` 不依赖用户机器上预装的 `rg`：

1. `scripts/ripgrep/manifest.json` 固定 ripgrep 版本、平台 URL、归档字节数、SHA-256 和归档成员。
2. `scripts/before-pack.cjs` 在 Electron Builder 收集 `extraResources` 前准备目标平台二进制；下载或归档成员校验失败会直接终止打包。
3. 归档只提取 `rg`/`rg.exe`、`LICENSE-MIT`、`UNLICENSE` 和 `COPYING`，并生成来源 notice/metadata。
4. sidecar 放在 asar 外的 `resources/setsuna-path`；main 用绝对路径注入 `SETSUNA_DESKTOP_RG_PATH`，同时把该目录置于 runtime/terminal PATH 首位。
5. `scripts/after-pack.cjs` 对包内二进制和许可证逐字节复核；原生目标还执行 `rg --version`，之后再完成 macOS ad-hoc 签名。

开发模式会依次尝试显式 `SETSUNA_DESKTOP_RG_PATH`、本地已准备 sidecar、系统 PATH；三者都不可用时仅内部内容搜索降级到受限 JavaScript adapter。发行版缺少 sidecar 时失败关闭，不走系统 `grep` 或 JavaScript 回退。

平台产物：

- macOS arm64/x64：DMG 安装包和原生自动更新用 ZIP；Release workflow 要求内部 app 完成 Developer ID 签名和 Apple 公证。
- Windows x64：NSIS EXE。

### macOS 签名与公证

使用 **Developer ID Application** 证书，导出的 `.p12` 必须包含对应私钥。
GitHub 仓库的 Settings → Secrets and variables → Actions 中配置：

| Secret | 内容 |
| --- | --- |
| `CSC_LINK` | `.p12` 文件的 Base64 内容 |
| `CSC_KEY_PASSWORD` | `.p12` 导出密码 |
| `APPLE_ID` | Apple 开发者账号邮箱 |
| `APPLE_APP_SPECIFIC_PASSWORD` | 在 Apple 账号「登录和安全性」中生成的 App 专用密码 |
| `APPLE_TEAM_ID` | 证书所属开发者团队的 Team ID |

证书与密码不放入仓库。可通过 `base64 -i /absolute/path/certificate.p12 | gh secret set CSC_LINK`
直接上传证书；其余值可在 GitHub 页面填写，或通过 `gh secret set <NAME>` 交互输入。

`electron-builder` 负责临时钥匙串、嵌套 Electron Helper、原生模块和 ripgrep 的签名，
并提交 app 公证、装订票据。使用内置 Electron entitlements 和 Hardened Runtime。
Release workflow 只向 macOS 打包步骤注入凭据，强制签名，并在收集产物前运行
`codesign --verify`、`stapler validate` 和 Gatekeeper 检查。缺少凭据或公证失败会阻止发布。
DMG 是包含已签名、公证 app 的分发容器，不单独提交公证。

本地打包自动使用登录钥匙串里的 Developer ID 证书；设置上述 Apple 公证环境变量后也会公证。
也支持先用 `xcrun notarytool store-credentials setsuna-notary` 交互保存公证凭据，
再设置 `APPLE_KEYCHAIN_PROFILE=setsuna-notary` 打包，避免把密码写进 shell 历史。
没有正式签名身份时，`after-pack.cjs` 保留 ad-hoc 签名供本机测试；此类包不能作为正式发布产物。

## CI

复现失败时，从 [CI 工作流](../../.github/workflows/ci.yml) 找到失败的 job、套件或分片，以及该 job 构建的共享包。新检出目录按[测试准备步骤](testing.md#首次运行完整测试)构建 Worker 和 Electron fixture 实际读取的包；单独执行测试不会取得另一项检查的构建产物。

常规 CI 在面向 `master` 的 PR 或手动触发时运行。macOS 并行执行静态检查、两片单元测试和两片集成测试。Windows runner 验证沙箱程序、账户、ACL、防火墙与受限进程，也检查桌面控制输入助手的格式、Clippy 和测试。改动检查名称或分片时，一并核对 GitHub 分支保护设置的必需检查。

### CodeQL

`.github/workflows/codeql.yml` 使用 advanced setup，仅在 `master` push、每周定时和手动触发时扫描 Actions、JavaScript/TypeScript、Python、Rust 和 Swift，使用固定的完整语言矩阵。PR 阶段运行上方的常规 CI；合并进入 `master` 后再运行 CodeQL，安全扫描告警在合并后产生。启用该工作流前，须关闭仓库设置中的 CodeQL default setup，避免 GitHub 拒绝 advanced setup 的结果上传。

Swift 使用 macOS runner 和 `manual` build mode，在 CodeQL 初始化后执行 `pnpm build:computer-use:mac`。原生助手由脚本直接调用 `swiftc` 编译，没有 Xcode 或 SwiftPM 项目，因此不能使用 `autobuild`。该构建仅依赖 Node 内置模块，不安装应用依赖，也不复用原生构建产物，确保 CodeQL 能跟踪实际编译。

## Release Workflow

[发布工作流](../../.github/workflows/release.yml)手动触发。`tag_name` 必填，可先用 `pnpm validate:release-version` 检查版本格式。工作流还会将标签去掉前导 `v` 后与根包版本核对。`release_name` 留空时使用 `Setsuna Desktop <tag>`。新建 Release 时 `draft` 默认开启，`prerelease` 默认关闭。更新已有 Release 时保留已有发布状态。

package job matrix：

- macOS Apple Silicon：`macos-15`，`package:mac:arm64`。
- macOS Intel：`macos-15-intel`，`package:mac:x64`。
- Windows x64：`windows-2025`，`package:win:x64`。

发布前必须先提交或复用发布 PR，并等待当前发布提交的 CI 全部通过。`validate-release` 校验版本后查询该 SHA 的最新 CI run；缺少记录、仍在运行或结果不是成功时立即阻止后续任务。已合入主分支的提交如没有对应 CI 记录，先对该提交手动运行 CI，不能用旧提交的通过结果代替。

发布随后在 macOS `quality-gate` job 中统一运行一次 typecheck 和完整 `test:unit`，并运行下方的集成测试门禁。两项门禁通过后，每个平台：

1. 安装依赖。
2. Windows 先执行 `build:windows-sandbox`，为真实 shell 测试准备原生进程启动器；随后所有平台执行 `test:release`，只覆盖必须跨平台验证的边界。完全访问模式也使用该启动器，不要求安装沙箱账号。
3. package。打包步骤为 Node 设置 4 GiB 堆上限，避免 Vite 的 renderer 依赖图超过托管 runner 默认约 2 GiB 的堆限制；该配置仅作用于构建进程。
4. collect release assets。
5. upload artifact。

`Integration release gate` job 在 macOS 上先构建 contracts 和 Feature packages（源码插件 Worker 与 Electron fixture 需要真实的包导出，不经过 Vitest source alias），再跑 `test:integration` 并上传 `diagnostic-*` 日志 artifact。集成测试失败会阻止 package/publish，不允许将失败降为诊断信号继续发布；正式发布资产只从 `release-*` package artifacts 收集。

publish job：

1. 下载所有 release artifact。
2. `prepare-github-release-assets.mjs` 校验三个安装包及两个 macOS 更新 ZIP 齐全且无重名，整理上传目录并生成 `SHA256SUMS` 和 `update.json`。
3. 写 release notes。
4. 用 `gh release create/edit/upload` 发布或更新 GitHub Release。

### Windows 路径门禁

Windows runner 可能同时暴露同一目录的 8.3 短路径和长路径，并伴随盘符大小写、分隔符或 junction 差异。路径是否位于 workspace、sandbox deny root/glob 是否命中等安全判断，必须先把参与比较的两侧规范到同一种 canonical path：

- 不要混用 `fs/promises.realpath()` 与普通 `realpathSync()` 的结果。普通同步实现不会可靠展开 Windows 8.3 短路径；需要同步解析时使用 `realpathSync.native()`，与异步原生解析保持一致。
- workspace root、candidate、deny root 和绝对 glob 的固定前缀必须采用同一套 canonicalization。只有在比较边界才统一分隔符和大小写，文件系统读写仍使用平台原生路径。
- 规则包含 glob 时，只 canonicalize 第一个通配符前实际存在的固定前缀，再拼回 glob 后缀；不要把 `*`、`?` 或字符组传给 `realpath`。
- 测试如果验证两个路径指向同一目录，必须用同一种 `realpath` 实现 canonicalize 实际值和期望值后再比较。除非路径的字符串表示本身就是对外契约，否则禁止直接断言原始路径字符串相等。
- canonicalization 的测试必须关闭无关的默认排除层，确保断言确实由目标 deny root/glob 命中，不能让 `.env` 等默认规则代替被测路径逻辑。

这类改动至少运行对应路径策略测试、`pnpm typecheck` 和 `pnpm test:release`。最终结论以 Release workflow 的 Windows x64 gate 为准；本地 macOS 通过不能替代 Windows 路径验证。

## Release 下载清单

公开下载包括 macOS arm64/x64 的 DMG 和 ZIP、Windows x64 NSIS EXE、供手动校验的 `SHA256SUMS` 和供客户端读取的 `update.json`。两份清单使用同一组 SHA-256 摘要。

客户端优先从 GitHub Release 读取 `releases/latest/download/update.json`。清单随正式版发布，包含实际 tag、各平台和架构的安装包文件名、下载 URL 和 SHA-256 摘要。使用自定义下载源且清单请求失败时，客户端从 GitHub 官方 Releases API 取得正式版 tag 和安装包摘要，再校验从所选源下载的文件。

macOS 的 ZIP 与 DMG 来自同一签名、公证 app。更新器优先选取同架构 ZIP，校验完成后由 main 在本机生成临时 Squirrel feed。

首次从未签名或尚无原生更新逻辑的旧版本迁移时，用户需要手动安装新版 DMG；后续版本可在应用内重启安装。

`scripts/release-assets.mjs` 定义三个平台的安装包与更新 ZIP 清单，供以下脚本共用：

- `collect-release-job-assets.mjs`：每个平台收集其安装包与更新 ZIP；任一必需文件缺失直接失败。
- `prepare-github-release-assets.mjs`：只接收清单中的安装包与更新 ZIP，拒绝重名或缺少平台的发布，并生成公开清单。
- `release-dry-run.mjs`：生成本地 `release-artifacts/dry-run/release-manifest.json` 预览；该文件不上传，也不为预览生成安装包校验和。

发布任务用 [run-with-log.mjs](../../scripts/run-with-log.mjs) 保存构建与测试输出，同时传递子进程退出码。集成测试和平台打包任务会上传 `diagnostic-*` 日志，保留 14 天。版本校验或 `quality-gate` 失败时查看对应步骤的运行日志。

同一 tag 重跑时，先上传新安装包与校验文件，再清理该版本已废弃的生成资产；保留自定义附件。此流程不会批量修改其他历史 Release。

## 验证分层

通用策略见 [测试与验证](testing.md)。先运行受影响的定向检查，再选择所需构建层：

| 改动 | 相关验证 |
| --- | --- |
| 文档 | 本地链接、源码入口、命令核对与 `git diff --check` |
| Runtime/server/contract | 定向 unit/integration、`pnpm typecheck`；需要确认产物时 `pnpm build:runtime` |
| Renderer | 相关业务行为测试、typecheck/lint；涉及打包或资源时 `pnpm build:renderer` |
| 打包/路径/发布 | 相关脚本与 `pnpm test:release`，再执行所需目标的 `pnpm package:*` |
| 本地发布清单预览 | `pnpm release:dry-run` |

`pnpm package`、各 `package:*` 和 `release:dry-run` 已包含完整 build。不要为了同一个验证目的把这些命令串行全跑，或在它们前面重复 `pnpm build`。发布验收仍需各受支持平台的实际打包门禁，本地单平台结果不能替代。
