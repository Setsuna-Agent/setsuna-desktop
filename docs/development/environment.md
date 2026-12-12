# 开发环境变量与进程配置

正常开发从仓库根运行 `pnpm dev`。启动器负责设置桌面和 runtime 的内部参数。配置模型、代理和工具时使用相应的设置页。下表按**谁读取、谁提供**区分可选覆盖项和进程内部值，避免把内部凭据复制到项目配置。

## 可以按需调整的开发选项

| 变量 | 未设置时 | 读取位置与用途 |
| --- | --- | --- |
| `ELECTRON_MIRROR` | 依次查 `npm_config_electron_mirror`、`NPM_CONFIG_ELECTRON_MIRROR`，再用 `https://npmmirror.com/mirrors/electron/` | [准备 Electron](../../scripts/prepare-electron.mjs)时选择二进制下载镜像。与应用内的更新下载源分开。 |
| `SETSUNA_DESKTOP_DEV_SERVER_URL` | 开发启动器填入 `http://127.0.0.1:5174` | [开发启动器](../../scripts/start-electron-dev.ts)传给 Electron 的界面地址。覆盖它不会修改 Vite 的监听配置，只应指向受信任的本机开发服务。 |
| `SETSUNA_DESKTOP_RG_PATH` | 开发版查 `.cache/ripgrep/<os>-<arch>/`，再查 PATH | [查找 ripgrep](../../apps/desktop/main/src/runtime/bundled-tools.ts)。覆盖值须为可执行文件的绝对路径。目录中的平台名是 `mac` 或 `win`，Windows 文件名是 `rg.exe`。 |
| `SETSUNA_DESKTOP_ENABLE_UPDATES` | 开发版默认关闭，打包版默认开启 | [主进程](../../apps/desktop/main/src/index.ts)只把 `1` 视为开发版启用。电脑控制实验模式禁用更新。设置为 `0` 不会关闭打包版的更新。 |
| `SETSUNA_DESKTOP_UPDATE_REPOSITORY` | `Setsuna-Agent/setsuna-desktop` | 主进程传给更新服务的发布仓库，格式为 `owner/repo`。 |
| `SETSUNA_DESKTOP_SKIP_LOGIN_SHELL_ENV` | 主进程启动打包版时请求补齐 macOS 登录 shell 环境 | 设为 `1` 可跳过这次读取。仅在 macOS 且调用方启用 `loadLoginShell` 时有效。[环境加载](../../apps/desktop/main/src/runtime/desktop-environment.ts) |

例如，排查搜索可执行文件的路径时，可以只在当前运行期间指定本机已经安装的 `rg`。先确认命令能找到可执行文件。安装版始终检查随包资源。

macOS 的 shell 可以只对这一条命令设置变量。

```sh
command -v rg
SETSUNA_DESKTOP_RG_PATH="$(command -v rg)" pnpm dev
```

Windows PowerShell 的环境变量对当前会话生效。下面在退出开发版后恢复原值。

```powershell
$previousRg = $env:SETSUNA_DESKTOP_RG_PATH
try {
    $env:SETSUNA_DESKTOP_RG_PATH = (Get-Command rg.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    pnpm dev
} finally {
    $env:SETSUNA_DESKTOP_RG_PATH = $previousRg
}
```

## 启动器和主进程自动提供的值

开发启动器先启动 Electron。主进程解析数据目录，准备本机服务，再由 [RuntimeProcess](../../apps/desktop/main/src/runtime/runtime-process.ts) 启动 [CLI](../../packages/desktop-runtime/src/cli.ts)。下表中的「必需」针对读取该值的进程，正常使用无需手填。

| 变量或参数 | 是否必需 | 来源、默认值和含义 |
| --- | --- | --- |
| `SETSUNA_DESKTOP_RUNTIME_ENTRY` | 可选 | 开发启动器提供 `dist/runtime/cli.cjs` 的绝对路径。缺省按应用根解析同一文件。 |
| `SETSUNA_DESKTOP_DEV_RELAUNCH_EXIT_CODE` | 仅开发重启协议使用 | [启动器与主进程约定](../../apps/desktop/main/src/dev-relaunch-protocol.ts)使用退出码 `75` 请求重新拉起应用。 |
| `ELECTRON_RUN_AS_NODE` | 桌面宿主启动 runtime 时设置 | 值为 `1`，让 Electron 或 macOS Helper 作为 Node 子进程执行。不要给启动桌面窗口的终端全局设置它。 |
| `--port` | 可选 | 主进程传入选好的本机端口。CLI 缺省使用 `0`，由系统分配，在 ready 消息中报告实际端口。 |
| `SETSUNA_DESKTOP_DATA_DIR` | CLI 必需 | 当前桌面数据根。工厂再拼接 `runtime/`。如果直接传入该子目录，会多出一层。[数据布局](../architecture/data-and-security.md#数据根) |
| `SETSUNA_DESKTOP_RUNTIME_TOKEN` | CLI 必需 | 主进程为 runtime 准备的认证值，无固定默认值。 |
| `SETSUNA_DESKTOP_APP_VERSION` | 可选 | 主进程传入应用版本。CLI 缺省使用 `npm_package_version`，两者均未提供时回退为 `dev`。 |
| `SETSUNA_DESKTOP_BUILTIN_SKILLS_DIR` | 可选 | 主进程传入应用根下的 `skills/`，工厂缺省从工作目录解析。 |
| `SETSUNA_DESKTOP_BUILTIN_PLUGINS_DIR` | 可选 | 主进程传入应用根下的 `plugins/`，工厂缺省从工作目录解析。 |
| `SETSUNA_DESKTOP_REQUIRE_BUNDLED_RG` | 打包版设置 | 值为 `1`。必须找到资源目录 `setsuna-path/` 下的可执行文件，不能用用户 PATH 里的另一个版本替代。 |

入口、子进程工作目录和环境由[进程环境构造器](../../apps/desktop/main/src/runtime/runtime-process-environment.ts)处理。应用根是 `.asar` 时，工作目录取其父目录，内置内容仍按应用根解析。[Runtime 工厂](../../packages/desktop-runtime/src/runtime/runtime-factory.ts)负责最终拼接数据和资源路径。

## 本机服务与凭据

主进程按可用服务成对注入下列值。各对凭据只对应自己的服务，没有可复制的默认值。排错时检查服务是否创建、子进程是否获得对应配置，避免记录凭据、整份进程环境或带授权头的请求。

| 服务 | 地址 | 认证值 |
| --- | --- | --- |
| 原生能力桥 | `SETSUNA_DESKTOP_NATIVE_BRIDGE_URL` | `SETSUNA_DESKTOP_NATIVE_BRIDGE_TOKEN` |
| 内置浏览器控制 | `SETSUNA_DESKTOP_BROWSER_CONTROL_URL` | `SETSUNA_DESKTOP_BROWSER_CONTROL_TOKEN` |
| 电脑控制 | `SETSUNA_DESKTOP_COMPUTER_CONTROL_URL` | `SETSUNA_DESKTOP_COMPUTER_CONTROL_TOKEN` |

Renderer 经[主进程请求桥](../desktop/main/runtime-and-ipc.md)访问桌面能力。已信任的扩展通过[宿主 API](../core/runtime/runtime-api.md)调用后端，无需读取这些环境变量。

## 平台打包与 Windows 沙箱

macOS 的 [after-pack](../../scripts/after-pack.cjs) 在未提供 `CSC_LINK` 和 `CSC_NAME` 时默认尝试本机 ad-hoc 签名并校验。可选项 `SETSUNA_DESKTOP_SKIP_ADHOC_SIGN=1` 只跳过这段本地处理。正式分发另按[签名与公证](build-and-release.md#macos-签名与公证)核对。

Windows x64 的资源名来自[沙箱契约](../../packages/features/windows-sandbox/src/contracts/runtime.ts)。[主进程资源准备](../../packages/features/windows-sandbox/src/main/desktop-resources.ts)区分开发机缓存和打包资源。下表的开发路径相对仓库根，随包路径相对应用资源目录。

| 变量 | 开发版来源 | 打包版与使用范围 |
| --- | --- | --- |
| `SETSUNA_DESKTOP_WINDOWS_SANDBOX_PATH` | 可选绝对路径，默认查 `.cache/windows-sandbox/win-x64/setsuna-sandbox-win.exe` | 必需，查 `setsuna-sandbox/setsuna-sandbox-win.exe`，不从 PATH 寻找替代程序。 |
| `SETSUNA_DESKTOP_SANDBOX_CURL_PATH` | 可选绝对路径，默认查 `.cache/sandbox-curl/win-x64/curl.exe` | 必需，查 `setsuna-path/curl.exe`。同目录还需 `curl-ca-bundle.crt` 与 `_curlrc`。 |
| `SETSUNA_DESKTOP_SANDBOX_CA_BUNDLE` | 有受管 curl 时由主进程准备 | 打包版要求可用，指向数据根 `sandbox-trust/curl-ca-bundle.pem`。 |
| `SETSUNA_DESKTOP_HOST_PID` | 主进程填入自身进程号 | 同样由宿主设置，无需手填。 |

macOS 上不保留这组 Windows 运行变量。具体执行范围参见 [Windows 沙箱](../features/desktop-workbench.md#windows-sandbox)。浏览器扩展集成验证用的扩展目录变量仅用于[对应测试](../features/browser.md#在真实-electron-中验证)。

## 工作树脚本能看到什么

[工作树脚本执行器](../../packages/desktop-runtime/src/adapters/workspace/worktree-setup.ts)把当前工作目录设为目标工作树，过滤继承环境中以 `SETSUNA_DESKTOP_` 开头的变量，并额外传入两条路径。执行超时为 10 分钟，支持取消。

| 路径 | macOS shell | Windows PowerShell |
| --- | --- | --- |
| 源目录 | `"$SETSUNA_SOURCE_PATH"` | `$env:SETSUNA_SOURCE_PATH` |
| 目标工作树 | `"$SETSUNA_WORKTREE_PATH"` | `$env:SETSUNA_WORKTREE_PATH` |

脚本涉及复制或移除文件时，先确认操作对象。新工作树可能尚未安装依赖，源目录也可能包含未提交的修改。[工作树生命周期](../features/desktop-workbench.md#工作树)

[返回本地开发](README.md) · [开发启动与打包差异](build-and-release.md) · [Runtime 启动与退出](../core/runtime/server.md#cli)
