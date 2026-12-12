# 桌面窗口怎样调用本机能力

工作区里的「打开文件夹」和「发送消息」都从 React 界面发起。前者需要操作系统打开目录，由 Electron 主进程处理。后者需要 Agent 运行时执行，主进程负责把请求转发过去。两条路径都经过 preload，它限定窗口能调用的方法。

| 想查的问题 | 先看哪一层 |
| --- | --- |
| 窗口没有打开，或者 runtime 退出后没有恢复 | [Electron main](main/README.md) · [runtime 子进程与 IPC](main/runtime-and-ipc.md) |
| 在设置里迁移数据目录，重启后怎样继续 | [数据目录与迁移](main/data-root.md) |
| 界面按钮怎样获得调用本机的权限 | [Preload 的固定接口](preload/README.md) · [主进程的原生能力](main/native-capabilities.md) |
| 点击发送或切换项目后，界面怎样取得新数据 | [React 界面](renderer/README.md) · [聊天](renderer/chat.md) · [工作区](renderer/workspace-and-debug.md) |
| 设置页、能力管理和通用控件怎样挂载 | [设置与能力](renderer/settings-and-capabilities.md) · [共享 UI](renderer/shared-ui-and-styles.md) |
| 要改终端、Git 变更、更新或内置浏览器 | [工作台功能](../features/desktop-workbench.md) · [浏览器](../features/browser.md) |
| 快捷键没有响应，或者截图不能加入草稿 | [快捷键](../guide/shortcuts.md) · [截图采集与编辑](screenshots.md) |
| 应用无响应或重启，需要找日志 | [按现象排查](../guide/troubleshooting.md) · [本机诊断](../features/diagnostics.md) |

## 信任边界

Main 管理桌面窗口和 runtime 子进程。Preload 在对应页面的隔离上下文运行。表中的每个入口代表一种权限范围，不能按名称推断它一定有独立的操作系统进程。

| 调用方 | 允许的入口 | 具体实现 |
| --- | --- | --- |
| 桌面工作台 | `window.setsunaDesktop` 的固定方法和订阅 | [桌面 preload](preload/README.md) |
| 截图选区、编辑和贴图 | 截图专用桥 | [截图窗口](screenshots.md#代码与进程边界) |
| 内置浏览器中的普通网页 | 网页自身的浏览器能力。由主进程从外部管理受控标签。 | [Guest 安全配置](../features/browser.md#guest-安全配置) |
| 已获授权的独立插件页面 | 独立 origin 下的应用桥，受页面生命周期限制 | [应用运行边界](../extensions/plugins/react-apps.md#边界) |
| 本地 Agent 服务 | 主进程提供的原生桥、浏览器控制与电脑控制接口 | [本机服务与凭据](../development/environment.md#本机服务与凭据) |

- Main 持有 Electron、Node、runtime token、browser CDP 和系统 API。
- Preload 持有 `ipcRenderer`，但只暴露固定方法。
- Renderer 通过受控 client 和桥调用本机服务，不持有 runtime token。
- `<webview>` 页面比 renderer 更不可信，不得继承桌面 preload 或 Node 能力。
- Runtime 是独立子进程，通过受认证的本地协议调用 main 持有的能力。发往模型供应商的网络请求也由 runtime 内的模型服务处理。

## 启动关系

1. Main 在 profile 初始化前决定数据根和维护模式。
2. 正常模式创建主窗口、splash、浏览器控制与原生 bridge。
3. `RuntimeHost` 启动本地 runtime，renderer 资源同步加载。
4. Main 完成必要的 IPC 与核心服务准备，通过 `desktop.whenReady()` 放行 [renderer 入口](../../apps/desktop/renderer/src/main.tsx)。界面应用偏好、激活 Renderer Feature，再挂载 React 根节点。外围恢复继续在后台执行。
5. Renderer 的 `DesktopDataRootGate` 再确认显示维护页面还是正常工作台。
6. 正常工作台创建 runtime client，拉取 snapshot 并订阅当前线程 SSE。

维护模式跳过正常的 runtime 启动和工作台请求，只开放恢复流程需要的能力。[维护窗口](main/README.md#4-维护窗口) · [启动时序与验收](../architecture/runtime-flows.md#启动性能约束硬性) · [请求和结果怎样传递](../architecture/README.md#先看请求和结果怎样传递)

## 跨层调用规则

### Renderer 调 Runtime

Core renderer 能力使用 `DesktopRuntimeClient`：

```text
Core renderer module
  → services/runtime-client/client.ts
  → preload runtime bridge
  → main RuntimeHost
  → runtime REST/SSE
```

纵向 Feature 通过 contracts 声明 typed operation，并使用宿主注入的 `FeatureOperationTransport`；两类 renderer 代码都不能直接拼 `/v1/*` 或访问 `127.0.0.1`。

### Renderer 调本机能力

使用 `window.setsunaDesktop.<namespace>`：

```text
feature / hook
  → preload fixed method
  → ipcMain handler
  → main domain module
```

新增能力需要同步 contracts、main IPC、preload 和 renderer，详见 [Runtime 与 IPC](main/runtime-and-ipc.md)。

### Runtime 调本机能力

Runtime 不通过 renderer。浏览器操作走 browser control loopback server，凭据与外链等原生能力走 native bridge。地址和 token 由 main 启动 runtime 时注入。

## 测试布局

```text
apps/desktop/main/test/
├── unit/          # 镜像 main/src
└── integration/   # runtime 恢复、窗口、工作区与对话导出的真实进程边界

apps/desktop/renderer/test/unit/
├── app/
├── composition/
├── features/
├── kernel/
├── services/
├── shared/
└── support/
```

Preload 当前通过 contracts、main IPC 和 renderer client 的组合测试约束。新增复杂 preload 状态机时，应优先把纯逻辑抽出并添加独立测试，而不是继续堆在 `src/index.ts`。
