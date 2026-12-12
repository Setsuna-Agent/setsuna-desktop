# 共享基础和本地运行时

一条回复从模型回到聊天界面，需要三方对同一件事达成一致。运行时负责执行并记录发生过什么，共享契约规定事件的含义，界面用这些事件还原对话。下面按你要改的内容找包。

| 问题 | 负责的包与文档 |
| --- | --- |
| 消息、工具调用或审批结果该用什么数据结构？ | `packages/contracts` 持有跨进程的通用类型、事件和传输契约。[契约](contracts/README.md) · [线程与事件](contracts/threads-and-events.md) |
| 请求怎样进入 Agent，在哪里调模型、调工具、存对话？ | `packages/desktop-runtime` 持有本地服务、执行循环和存储适配。[Runtime](runtime/README.md) |
| 内置功能如何声明依赖、取得宿主能力、在关闭时释放资源？ | `packages/feature-core` 定义装配和生命周期。[Feature Core](feature-core/README.md) |
| 聊天或设置页面在哪里给功能留出位置？ | `packages/renderer-contracts` 定义插槽契约，`packages/renderer-ui` 提供通用控件和主题。[界面扩展](../designs/current/renderer-plugin-runtime.md) · [共享 UI](../desktop/renderer/shared-ui-and-styles.md) |
| 插件中的 React 应用从哪里取得宿主接口和控件？ | [`packages/app-sdk`](../../packages/app-sdk/src/index.ts) 导出 `@setsuna/app`，通过[受限桥](../../packages/app-sdk/src/bridge.ts)调用获准的能力。[自定义应用](../extensions/plugins/react-apps.md) · [可选 OpenUI](../extensions/plugins/react-apps.md#可选-openui) |

## Core 与 Feature 的判断线

判断一项能力是否属于 Core，先看它的使用者和生命周期。

- 多个彼此无关的业务 Feature 都依赖它。
- 它定义线程、turn、message、tool run、审批或进程安全边界等系统语义。
- 删除任意一个业务 Feature 时，它仍必须存在。
- 它是组合协议或 transport，而不是某个业务 use case。

一段能力应进入 `packages/features/<name>`，通常是因为它拥有稳定业务 identity，并能连同自己的 contracts、settings、operation、event、view 和 native bridge 一起删除。

不要为了“复用”把单一业务 owner 的 DTO 或 service 上提到 Core。只有第二个真实消费者出现、且双方依赖的是同一语义时，才抽出公共 primitive。

## 依赖方向

```text
contracts          feature-core
    │                   │
    ├──── Core runtime ─┤
    │                   └── Feature contracts/process entry
    ↓
desktop host composition
```

- `contracts` 不导入 runtime、Electron、React 或具体 Feature。
- `feature-core` 不导入具体 Feature，也不解释业务 event/settings/tool result。
- `desktop-runtime` 可以在唯一 composition root 导入 Feature runtime entry；通用 loop、port 和 adapter 不能反向依赖 Feature 实现。
- Feature 之间只导入 `/contracts`，不导入对方 runtime/renderer/main/preload。
- `renderer-contracts` 定义桌面界面插槽，`renderer-ui` 提供共享控件与样式。构建应用 SDK 时，[资源准备脚本](../../scripts/prepare-app-sdk-assets.mjs)还会把共享 UI 打进 SDK 产物。具体 Feature 的业务状态留在所属包。

精确规则由 [边界检查脚本](../../scripts/check-feature-boundaries.mjs) 与 `pnpm check:architecture` 校验。

## 修改 Core 前的检查

1. 这个类型或服务是否真的有多个无关业务消费者？
2. 它能否作为某个 Feature 的私有 contract 或 Capability 留在 owner 内？
3. 修改是否会扩散到 runtime、main/preload、renderer 或持久事件？
4. 是否改变通用安全、取消、序列、兼容或恢复语义？
5. 是否需要同步 [总体架构](../architecture/README.md) 或 [变更扩散图](../architecture/change-map.md)？
