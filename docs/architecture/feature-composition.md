# Feature Composition 落地基线

Setsuna Desktop 用纵向 Feature 收拢跨 contracts、runtime、Electron main/preload 与 renderer 的业务所有权。Feature Composition 本身不是运行时可安装插件平台，也不负责动态发现或版本协商；Renderer 内部的 UI 组合交给独立的 [Renderer Plugin Runtime](../designs/current/renderer-plugin-runtime.md)。

- 不为业务 Feature 新增第二份 Registry、额外状态维度、版本协商、代码生成或运行时动态发现。
- 源码与各进程 composition root 是运行时 Feature inventory 的事实来源。
- package export、TypeScript reference 和 build script 只是静态构建图，不得反向成为第二套运行时 catalog。

当前 Feature 的参与进程、required/optional 状态与业务职责见 [Feature 总览](../features/README.md)；组合内核的具体实现见 [Feature Core](../core/feature-core/README.md)。

## 所有权边界

```text
packages/features/<feature>/src/
  ├─ contracts  跨进程 DTO、Capability、operation、event、settings
  ├─ runtime    use case、route、tool、projection、service
  ├─ renderer   typed controller、Slot contribution、messages、style
  ├─ main       可选 native handler 与资源生命周期
  └─ preload    可选固定 bridge contribution

packages/feature-core
  └─ 只提供组合协议；不能导入具体 Feature
```

Feature 是业务 owner，不是跨进程对象。每个进程只加载自己的静态入口；没有真实行为时不创建占位模块。Feature 之间只能依赖 `/contracts` 中的窄 Capability，不能导入彼此实现。

以下情况留在 Core：多个无关业务共同依赖的 thread/turn/message 语义、进程安全边界、通用 UI 框架。只有一个明确 owner、可整体删除的设置、状态、事件、工具或视图属于 Feature。

## 各进程怎样装配

核对某个具体包时，先查[包与进程对照](../features/README.md#包与进程对照)。同一个包可以只在部分进程启用。下面的入口决定了实际装配范围。

每个 Feature 用稳定的 ID 声明一次身份。四个执行环境各有一个装配入口，各自只加载实际使用的模块。preload 与页面的 renderer 共用操作系统进程，但在隔离环境中组合固定的桥接方法。

| 执行环境 | 装配时负责的工作 |
| --- | --- |
| runtime | 登记 settings，按能力依赖顺序激活和清理服务 |
| renderer | 合并 messages，在 Feature scope 中登记界面插槽，统一发布初始界面 |
| main | 按依赖顺序激活本机服务，在 scope 结束时撤销 handler 和资源 |
| preload | 校验 bridge key 与冲突，一次性组合固定接口 |

宿主通过有类型的 Capability 注入能力。这样可以约束每个 Feature 取得的权限，并在测试中替换实现。各进程在哪里登记模块、如何避免把 Node/Electron 依赖带进 renderer，见[开发一个新功能](../features/adding-a-feature.md)。

## 失败语义

装配分为结构校验和执行。图校验失败时不运行任何 setup；settings 或 bridge 声明发生冲突时不发布半份目录。执行开始后，宿主按 required/optional 策略决定能否继续启动。远程服务暂不可用时，Feature 可以报告 degraded，让读者仍能从设置页修复。详细状态转换和资源释放顺序见[Feature Core](../core/feature-core/README.md)。

跨 Feature 的初始结果也须一次发布。setup 后的宿主绑定或初始插槽事务失败时，`completeFeatureHostActivation` 先逆序撤销宿主绑定，再释放 composition。Renderer 在 `createRoot()` 前显示可重新加载的故障界面。runtime 开始关闭时先解除管理接口与 composition 的绑定，避免向外暴露已经退出的能力。

## Settings、事件与 renderer contribution

- Settings document 只保留 schema/migration/revision、public/secret projection、patch 与已使用的 `syncPolicy`。完整静态 settings catalog 在图校验通过后一次性验证并发布；任一文档无效时不得部分注册。生效时点由对应 service lifecycle 负责。
- Core `RuntimeEvent` 保持封闭 union；只有所属 Feature 解释的持久状态使用 `feature.event` envelope 和 owner codec/migration。
- Runtime projection query 从缓存 `throughSeq + 1` 追到查询开始时固定的 durable high water；不维护 live buffer、tail 或 gap 状态机。
- Renderer 的 Core projection 是唯一 SSE sequence owner。Feature event 只触发 typed snapshot 刷新，不在 renderer 维护第二套 reducer。
- Renderer Feature 在 setup 中通过 scope-bound `context.ui` 注册 typed Slot contribution；Renderer host 必须显式提供 registrar factory，disposer 自动进入同一 `FeatureScope`。禁止在 React component/hook/effect 中注册。初始 graph 一次校验和 commit，keyed owner 的 `requiredKeys` 逐 key 验证；后续 mount/replace/preference 变更使用串行 transaction，失败保留上一 snapshot。
- 外部 Plugin 的 renderer contribution 仍走受限 gateway：`tree` 投影为宿主组件，自由 HTML/CSS/JavaScript 只在独立 web origin 页面中运行；配置 `webpage.url` 时直接复用 Browser Feature 原生网页。这些 UI 都不能注入主 Renderer React/DOM/全局 CSS，也不获得任意 IPC 或 Feature 内部 Capability。Plugin extension 只有通过信任校验后，才会在独立 Node worker 中经由显式 capability 和受控 host API 运行。

层级 Slot Tree、布局偏好、inspection、host tree/sandbox Plugin UI 与 React client bundle 的延期条件见 [Renderer Plugin Runtime 设计](../designs/current/renderer-plugin-runtime.md)。

## 持久兼容责任

一旦有数据使用某个 ID，负责该数据的 Feature 就必须处理改名与删除。

- settings/event/tool-result 的 rename 必须在同一 Feature 中提供 decoder 或 migration。
- 删除 Feature 时，如果历史数据仍需读取，只保留最窄的 legacy decoder/migration，不保留空 Feature 壳。
- Feature identity 只在 contracts 的 `defineFeature()` 声明；package manifest 只保留标准 package name/version。

删除或暂时缺失 owner 时，读取行为固定如下：

- `feature.event` 原始记录继续保留。Core projection 只推进全局 `lastSeq`，不解释未知 payload；没有 owner projection 时不会阻断线程读取。
- 已知 Feature 遇到属于自己但未注册的 event type/schema version 时仍 fail closed，必须由 owner 补 decoder/migration，不能静默吞掉。
- 未注册的 tool-result envelope 返回 `null`，renderer 使用通用工具结果展示；原始数据不改写。
- 未注册 settings document 不出现在 API、导出或 UI catalog 中，但磁盘文件不会因删除 Feature 自动清理。
- 确需移除历史数据时，使用显式的一次性 migration/quarantine，并单独验证备份与回滚；Feature package 删除本身不获得隐式删数据权限。

## 边界检查

`pnpm check:architecture` 调用[Feature 边界检查](../../scripts/check-feature-boundaries.mjs)，核对稳定身份、进程入口与包导出、构建引用、宿主装配位置以及跨包导入方向。是否选对业务归属、旧客户端能否恢复、失败时是否留下已登记资源，需要在真实调用方检查。

## 最短改动路径

新增功能时，按[开发一个新功能](../features/adding-a-feature.md)创建包、接入参与进程并验证一次真实操作。持久化或原生能力只在业务需要时引入。

删除 Feature 时，先确定已有数据如何读取，再拆除装配入口。

1. 先列出持久 settings/event/tool-result identity，并决定“继续可读、显式迁移/隔离、还是允许只保留原始记录”；默认不删磁盘数据。
2. 从所有参与进程 composition root 移除一次登记，再删除只服务它的 host adapter/provider/context。
3. 删除 Feature package、对应 package export、root/runtime dependency、TypeScript reference/path 和 lockfile 项；workspace build 与 Vite/Vitest source alias 会自动收缩。
4. 删除旧 Config/client/page switch、中央兼容分支及只验证旧路径的测试；通用 fallback 必须仍能展示未知 tool result 并读取含未知 Feature event 的线程。
5. 如历史数据仍需解释，只保留最窄 owner-local legacy decoder/migration；不要保留空 Feature 壳，也不要创建全局 tombstone Registry。
6. 运行完整验证，并检查打包清单不再包含该 package；需要清理历史数据时另走显式、可恢复的数据迁移。

内核与各执行环境的源码入口见 [Feature Core](../core/feature-core/README.md)，各功能的实现入口见[按功能找实现](../features/README.md)。
