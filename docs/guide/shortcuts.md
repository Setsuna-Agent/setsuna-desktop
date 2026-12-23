# 键盘快捷键

在「设置 → 键盘快捷键」搜索操作名，可以查看当前绑定。下表列出桌面工作台的默认值。改键只影响当前操作系统。设计画布内的编辑命令见[画布编辑](../features/design.md#画布编辑)。

## 导航和搜索

| 操作 | macOS | Windows |
| --- | --- | --- |
| 新建对话 | `⌘ N` | `Ctrl+N` |
| 添加项目 | `⌘ O` | `Ctrl+O` |
| 全局搜索 | `⌘ K` | `Ctrl+K` |
| 搜索当前对话、文件、变更、审查或网页 | `⌘ F` | `Ctrl+F` |
| 后退 / 前进 | `⌘ [` / `⌘ ]` | `Alt+←` / `Alt+→` |
| 上一个 / 下一个可见会话 | `⌥ ↑` / `⌥ ↓` | `Alt+↑` / `Alt+↓` |
| 返回对话主页，保留当前对话 | `⌘ 1` | `Ctrl+1` |
| 打开 Pull Request | `⌘ 2` | `Ctrl+2` |
| 打开自动化 | `⌘ 3` | `Ctrl+3` |
| 打开已配置的助理对话 | `⌘ 4` | `Ctrl+4` |
| 打开设计工作区 | `⌘ 5` | `Ctrl+5` |
| 打开设置 | `⌘ ,` | `Ctrl+,` |
| 打开能力管理 | `⇧ ⌘ X` | `Ctrl+Shift+X` |
| 切换明暗主题 | `⇧ ⌘ M` | `Ctrl+Shift+M` |
| 打开或关闭运行活动中心 | `⇧ ⌘ A` | `Ctrl+Shift+A` |

切换会话时按侧栏显示顺序移动，跳过折叠分组和未展开的会话，到首尾停止。要找隐藏的对话，可以先展开对应分组或用全局搜索。

## 对话和截图

| 操作 | macOS | Windows |
| --- | --- | --- |
| 聚焦对话输入框 | `⇧ ⌘ L` | `Ctrl+Shift+L` |
| 停止当前任务 | `⌘ .` | `Ctrl+.` |
| 显示或隐藏环境概览 | `⇧ ⌘ O` | `Ctrl+Shift+O` |
| 截图 | `⌥ ⌘ S` | `Ctrl+Alt+S` |
| 隐藏当前窗口并截图 | `⌥ ⇧ ⌘ S` | `Ctrl+Alt+Shift+S` |

`⌘` 是 Command，`⌥` 是 Option，`⇧` 是 Shift。两组截图快捷键在全系统生效。在设置页、其他应用中或 Setsuna 最小化时都能截图。只有「添加到草稿」会把图片交给输入框。[截图与贴图](../desktop/screenshots.md)

## 工作区和终端

| 操作 | macOS | Windows |
| --- | --- | --- |
| 切换左侧栏 | `⌘ B` | `Ctrl+B` |
| 切换右侧工作区 | `⇧ ⌘ B` | `Ctrl+Shift+B` |
| 打开、聚焦或关闭底部终端 | `Control + 反引号` | `Ctrl + 反引号` |
| 在右侧新建终端 | `⇧ ⌘ + 反引号` | `Ctrl+Shift + 反引号` |
| 文件 | `⇧ ⌘ E` | `Ctrl+Shift+E` |
| 变更审查 | `⇧ ⌘ G` | `Ctrl+Shift+G` |
| 变更 | `⇧ ⌘ H` | `Ctrl+Shift+H` |
| 侧边对话 | `⇧ ⌘ S` | `Ctrl+Shift+S` |
| 对话调试 | `⇧ ⌘ D` | `Ctrl+Shift+D` |
| 打开内置浏览器 | `⌘ T` | `Ctrl+T` |
| 刷新 / 忽略缓存刷新当前网页 | `⌘ R` / `⇧ ⌘ R` | `Ctrl+R` / `Ctrl+Shift+R` |
| 新建工作区标签页 | `⇧ ⌘ T` | `Ctrl+Shift+T` |
| 关闭当前工作区标签页 | `⌘ W` | `Ctrl+W` |

新建标签页跟随焦点。在底部新建终端，在右侧打开导航页。焦点在工作区外时，关闭标签页作用于右侧当前标签页。macOS 切换底部终端使用 **Control** 键。

## 修改或恢复按键

1. 在设置中找到操作，点已有组合进行修改，或点「添加快捷键」为同一操作保留多种按法。
2. 按下新组合。录制期间按 `Esc` 放弃，按 `Backspace` 或 `Delete` 清除选中的绑定。应用会提示系统保留、重复或无法识别的组合。
3. 如果其他操作已使用该组合，先核对冲突提示中的操作名。确认替换会解除原操作对这组键的绑定。
4. 只改错一项时，使用该行的恢复按钮。「恢复默认」会重置当前平台的全部绑定。

某个按键无反应时，先检查绑定，再确认当前页面有对应的操作对象。例如，刷新需要可见的浏览器页面。录制快捷键时会暂停全局截图。如果系统或其他应用已占用截图组合，可以在这里改键或清除绑定。

维护默认值时对照[命令清单](../../apps/desktop/renderer/src/shared/shortcuts/keyboardShortcutCommands.ts)、[录制与冲突处理](../../apps/desktop/renderer/src/features/settings/shortcuts/KeyboardShortcutsSettings.tsx)和[应用快捷键分发](../../apps/desktop/renderer/src/app/controller/useAppKeyboardShortcuts.ts)。

[返回文档首页](../README.md)
