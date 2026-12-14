# Windows 原生沙箱 V1

状态：已实施，目标平台为 Windows x64。

## 目标

- Windows 的受限 shell 默认不能静默退化为宿主执行。
- 日常执行不提权；只有安装、修复和卸载触发 UAC。
- 离线命令完全禁止网络，在线命令只能经过 Setsuna 管理的认证出口。
- 工作区写入、受保护元数据和进程树由 Windows 原生安全对象约束。
- sidecar、Electron main、preload、renderer 和 runtime 使用显式版本协议。

## 非目标与安全边界

这不是 microVM、容器或 Windows Sandbox。V1 不承诺：

- 抵御 Windows 内核漏洞或本机管理员；
- 抵御桌面账户或其他宿主进程在沙箱外重写受管路径的 DACL、owner 或 completion marker。它们拥有与
  沙箱管理器相同或更高的宿主权限，属于信任边界外；沙箱内进程则由 mutation deny 中的 `WRITE_DAC` /
  `WRITE_OWNER` 和进程创建 mitigation 约束；
- 隐藏所有宿主可读文件。受限账户仍可能读取原 DACL 已向普通用户开放的路径；
- 表达路径级 read deny 或 glob deny。请求包含 `deniedRoots` 或 `deniedGlobRegExpSources`
  时 provider 必须拒绝；
- 为尚不存在的 `.git`、`.agents`、`.codex` 子目录预留 NTFS deny。runtime 会保护执行前已存在的
  元数据目录并保留命令预检，但需要强 read confidentiality 或动态路径保留时应使用 VM 级 provider；
- 支持 UNC、映射网络盘、可移动盘或非 NTFS 工作区；
- 任意依赖 Windows Schannel 默认凭据的客户端都可用。restricted token 会拒绝默认凭据获取；runtime
  中的 `curl` 由随应用打包的 LibreSSL 版本承载，但显式调用系统 `curl.exe` 或 PowerShell
  `Invoke-WebRequest` 仍受这一限制；
- 把在线出口串接到上游代理。上游代理会接管 DNS，V1 无法把同一次已校验解析固定到最终 socket，
  因而 runtime 配置为代理路由时会 fail closed；
- 在 V1 中承载 app-server 的任意 argv/PTY 协议。该入口在 Windows 收到受限策略时仍保持 fail-closed。

因此 V1 的核心保证是：对支持的固定 NTFS 路径提供写入完整性边界，对子进程树提供生命周期边界，
并对网络提供离线或认证代理出口边界。

## 组件

跨进程实现由 `packages/features/windows-sandbox/` 纵向拥有：`contracts` 定义 IPC、native bridge 与
runtime Capability，`main` 管理 sidecar、信任快照和认证出口，`preload` 暴露窄桥，`renderer` 提供设置
扩展，`runtime` 探测 provider 并物化执行请求。四个宿主 composition root 只负责注入窗口、网络路由、
本机资源路径和通用 shell port；Core contracts 与 `PcLocalToolHost` 不持有 Windows 专用 DTO 或实现。

### Rust sidecar

`native/windows-sandbox` 生成单个 `setsuna-sandbox-win.exe`，包含：

- `status` / `doctor`：验证协议、状态文件、账户标记、组关系、Winlogon 隐藏项、防火墙规则、
  生命周期锁和受保护 runner；
- `install` / `repair`：通过 `ShellExecuteExW(runas)` 执行一次提权安装；
- `uninstall`：只删除 SID 和管理标记均匹配的 Setsuna 身份；
- `run --request <absolute-json>`：读取并验证执行请求，配置 ACL，然后在隔离账户中启动命令；
- `run-managed --command <command> --supervisor-pids <pids>`：使用宿主身份与桌面托管命令，不依赖沙箱账户安装；
- `internal-child`：在隔离账户登录会话内构造 restricted token 并创建最终 shell。

安装状态位于 `%ProgramData%\Setsuna Desktop\Sandbox`。两个随机账户密码使用 machine-scope DPAPI
加密，状态目录、状态文件和锁文件都使用 protected DACL；沙箱组具有显式 full deny。可由沙箱账户执行
但不能修改的 runner 副本位于 `%ProgramData%\Setsuna Desktop\Sandbox Runner`，每次状态检测都会复核其
protected DACL 和与当前打包 sidecar 的 SHA-256 一致性。账户和组带固定管理标记，避免接管同名既有身份，
并被隐藏于 Winlogon 用户列表。

`run` 在完整命令生命周期持有 shared lifecycle lock；安装、修复和卸载必须非阻塞地取得 exclusive lock。
仍有命令运行时，维护操作会直接拒绝，不会删除其账户 SID 对应的防火墙规则。

### Runtime provider

runtime 只从 `SETSUNA_DESKTOP_WINDOWS_SANDBOX_PATH` 使用绝对 sidecar 路径，不搜索 `PATH`。
provider 通过 runtime composition 绑定到通用 `ShellSandboxProvider` port；Core shell policy 只消费能力、
环境补丁、control root 与 request writer，不直接导入 Windows adapter。
每次执行创建独立临时根：

- `sandbox-request.json` 留在 control root，启动前只向所选隔离账户临时授予 read/delete；账户 runner
  读取并复核后、创建最终 restricted shell 前必须删除该文件；
- `work/` 才作为 `TEMP` / `TMP` 和可写临时根。

请求包含协议版本、命令、cwd、workspace、权限 profile、显式根、网络模式、筛选后的环境和 supervisor
PID。sidecar 同时监控 runtime 与 Electron main；任一监督进程退出都会终止 Job Object 中的完整进程树，
避免在线命令在本机认证代理消失后继续存活。

### 宿主执行、桌面与进程生命周期

实际执行计划的 provider 决定启动路径，不能只看权限 profile：关闭 OS sandbox 的受限 profile 也可能得到
`bypass`。Windows 的 `bypass` 通过 `ShellSandboxProvider.managedCommand` 使用同一 native launcher，
继承宿主所在桌面；`windows-native` 的 restricted shell 固定使用私有桌面，调用方不能覆盖。macOS 沿用
现有实现。托管 launcher 缺失、启动失败或 supervisor 不可用时明确失败，不退回无 Job 的直接启动。

launcher 自身使用 Windows GUI subsystem，宿主 shell 使用 `CREATE_NO_WINDOW` 抑制初始控制台；不对宿主
GUI 设置 `SW_HIDE`，也不通过私有桌面隐藏所有后代。宿主命令主动创建的窗口可以出现。后台与 `persist`
只描述生命周期，不决定桌面归属，不按命令关键词、执行时长或 `persist` 猜测窗口模式，也没有 `display` 参数。

宿主和受限 shell 共用命令准备逻辑：引导 shell 通过系统目录中 `chcp.com` 的绝对路径将当前控制台的输入、输出代码页切换为
UTF-8（65001），再启动实际执行命令的 `cmd.exe`，匹配 runtime 的流式 UTF-8 解码。不能把原命令直接
拼接在 `chcp` 后面，因为 `cmd.exe` 会先解析整行，中文 `echo` 参数可能已经按旧代码页转换。
原命令通过本次子进程的 Unicode 环境块保存，引导 shell 使用延迟展开将其原样传入新 shell，避免提前解析
引号、管道、变量等语法。两层 shell 都留在原 Job 和桌面内。设置不修改系统区域设置；`ping` 等遵循控制台
代码页的子进程继承 UTF-8，显式指定其他编码的程序仍按自身设置输出。

两条 Windows 路径都保证进程挂起时已经加入不可 breakaway 的 Job，然后才恢复执行。首次创建使用
`PROC_THREAD_ATTRIBUTE_JOB_LIST` 原子绑定，避免 launcher 在创建与单独分配 Job 之间被杀时留下挂起孤儿。
`CreateProcessWithLogonW` 不支持该扩展启动参数，因此 `run` 先创建已在 Job 内的 `internal-run` broker；
跨账户 runner 从 broker 继承外层 Job，再挂起加入原有执行 Job。所有层级均禁止 breakaway。
根进程退出时记录其退出码，
但 launcher 持续等待 Job 内全部进程结束，然后返回根退出码。等待期间保留 stdio、临时目录和沙箱资源租约。
supervisor 在命令执行前打开为进程句柄，此后不重新按 PID 查找；runtime 或 Electron main 退出会终止整棵树。
用户主动停止时终止 launcher，由 kill-on-close Job 收回包括已失去父进程的后代。`persist: true` 可跨回合，
不能跨 runtime 或应用重启存活。所有监督只在命令启动时创建，不增加应用冷启动工作。

### Electron main 与设置页

Electron main 持有 sidecar 路径、UAC 生命周期和沙箱出口。preload 只暴露窄方法：

- `getStatus()`；
- `runAction('install' | 'repair' | 'uninstall')`。

设置页只在 Windows 显示状态卡，并按状态提供检测、安装、修复或卸载。所有 action 在 main 中串行化。

## 文件系统权限

安装创建 `SetsunaSandboxUsers`、`SetsunaSbOffline` 和 `SetsunaSbOnline`。两个用户名特意控制在
Windows 本地 SAM 账户的 20 字符限制内，并与上游 Codex 一样同时加入专用沙箱组和 Windows 内置
`Users` 组：内置组提供系统 runtime/工具链的标准读取基线，专用组承载 Setsuna 管理的 root ACL。
readiness 会同时验证这两个必要成员关系并拒绝其他本地组。执行时：

1. 所有输入路径先 canonicalize，并限制为固定本机 NTFS 卷；
2. readable roots 先用隔离账户 token 做真实 `AccessCheck`；仅在现有 Windows ACL 不足时，向稳定
   `SetsunaSandboxUsers` 组补 read/execute ACE。目录 root 使用可继承 ACE，文件只修改所指对象；后续命令
   复用既有授权，不按 logon 重写已有子树。首次物化时以不跟随 reparse point 且禁止 delete sharing 的句柄
   钉住每个对象，再逐对象执行非递归 DACL 更新；junction/symlink 只允许指向同一授权 root 内部，外链直接
   fail closed，OneDrive 等非 name-surrogate placeholder 仍按普通对象处理。目录树完成两轮并发缺口校正后才写入
   独立 completion marker；命中 marker 的后续执行只校验根对象上的 marker 与策略 ACE，不递归重扫目录树；最终命令
   进程树在创建时启用不可变的 FSCTL system-call disable mitigation，禁止命令在物化完成后创建 junction/symlink；
3. 每种稳定写策略生成一个 capability SID。新的 writable root 首次授权时安装可继承 capability ACE；后续命令
   以独立 marker 判断完整物化是否完成，避免进程在 root ACE 写入后异常退出时把半完成子树误判为成功；每次执行
   独有的空临时目录只加非递归 logon SID ACE；
4. 如果隔离账户原本不能访问稳定 root，同时为稳定沙箱组安装对应 read 或 write ACE，让账户 token 检查和
   restricted SID 的写检查都能通过；
5. read-only workspace 与已存在的 protected writable root 向 capability 安装稳定 mutation deny，覆盖宽泛宿主
   allow 或从 workspace 继承的 write allow，同时保留读取；
6. Job Object 结束后回收本次 logon SID 的临时目录 ACE 和 request-bootstrap ACE；稳定 capability、group
   和 deny ACE 留作复用；
7. workspace、cwd 与额外授权 root 的私有祖先仅向稳定沙箱组授予非继承的 read/execute，
   供 Node、esbuild 等 runtime 执行 `lstat`/`realpath` 和向上枚举包边界；该权限只作用于祖先目录对象，
   不继承到兄弟目录或文件；
   若系统所有的祖先目录拒绝宿主读取其 DACL，则不追加 ACE，让受限进程按既有 ACL 在实际访问时 fail closed；
8. 受限 token 保留 `SeChangeNotifyPrivilege` 完成祖先遍历，但不会得到宿主用户的权限或凭据。

最终 shell 与上游 Codex 一样使用
`CreateRestrictedToken(DISABLE_MAX_PRIVILEGE | LUA_TOKEN | WRITE_RESTRICTED)`，restricting SID 按顺序包含
policy capability、专用隔离账户 SID、本次 logon SID 与 `Everyone`。`Everyone` 是 Windows 基础对象的兼容
SID；缺少它时，普通 `>NUL` / `2>NUL`、Winsock 初始化和 curl-for-win 会在进程初始化阶段失败。默认 DACL
也与上游一致包含 capability、logon SID 和 `Everyone` 的 `GENERIC_ALL`，否则 PowerShell/cmd 管道、系统 curl
等依赖默认安全描述符的 IPC 会在初始化阶段失败。这意味着使用可预测名称且没有显式安全描述符的管道、mutex
或共享内存不具备跨本机账户隔离；需要该隔离的工具必须自行安装显式 DACL。外层 account runner 从机器级只读
副本启动，并被放入不可 breakaway、close 即 kill 的 Job Object。内部 child 入口在读取 request 或 capability
之前校验父进程确实由桌面账户跨账户启动，沙箱进程不能直接借用其他持久 capability。

`WRITE_RESTRICTED` 只对 write-like access 执行 restricting SID 二次检查。因此 V1 的原生边界是专用账户身份、
写入范围和网络出口，不把 readable roots 当作 workspace 之间的读取隔离边界；这与上游 Codex 的 Windows
sandbox 语义一致。需要 path-specific read deny 的策略会以 unsupported-policy 失败，而不是静默降级。

和上游相同，宿主上带有显式 `Everyone` write allow 的对象仍可由隔离账户写入；专用账户的第一轮 DACL
检查负责隔离普通用户私有路径，capability 则开放稳定 writable roots。read-only workspace 与 protected roots
会在对应根上安装显式 capability mutation deny，并向普通继承子项传播；但 Windows 的显式子项 allow 排在
继承 deny 之前，因此 V1 不把已单独放宽的子项描述成精确写隔离。CI 的真实账户 smoke 覆盖私有 read-only
子树上的继承宽泛写 ACE、普通未授权外部目录、workspace 写入、protected root 与进程初始化兼容性。

## 网络

沙箱通过 Windows Filtering Platform（WFP）的 `ALE_AUTH_CONNECT` 按账户限制出站。域、专用和公用
防火墙配置可以分别关闭或全部关闭，安装、修复和卸载均不改变这些开关。

- offline：阻断 loopback 与 non-loopback 的所有出站；
- online：阻断所有 non-loopback、所有 loopback UDP、全部 IPv6 loopback、除 `127.0.0.1` 外的
  IPv4 loopback，以及 `127.0.0.1` 固定代理范围以外的 TCP。

两个账户还通过 `ALE_AUTH_RECV_ACCEPT` 拒绝外部发起的非回环连接，保留本机访问开发服务器的能力。
安装时仍为全部配置写入按账户限定的 Windows Firewall 出站规则，启用的配置可提供额外保护。
其中显式允许在线账户连接本机代理，以支持默认禁止出站的配置。

安装和修复在变更账户前先连接 BFE。每次执行前检查 WFP 提供程序及过滤器的启用状态、
账户 SID、过滤条件与阻断动作。随后用实际沙箱账户尝试连接禁止访问的 IPv4 和 IPv6 回环地址，
仅接受 Winsock 明确返回的访问拒绝。连接成功、超时或端口无人监听都会阻止命令启动。
设置页的 `doctor` 会分别走一遍离线和在线执行路径，探测无需公网或 DNS。

允许范围为 `127.0.0.1:61080-61089`。Electron main 必须同时占用全部十个端口；任一端口已被其他
进程占用就 fail closed。所有 listener 使用每次应用启动随机生成的 Basic 凭据。代理拒绝 localhost、
单标签主机、私网、链路本地、组播和保留地址；direct route 的最终 DNS 结果也在交给 socket 前复核。
如果 runtime 路由解析为上游代理，环境下发和每次请求都会拒绝，因为代理侧 DNS 无法在本机可靠复核。

offline 请求会从最终环境删除全部 proxy 变量。online 请求只设置规范化的大写 `HTTP_PROXY`、
`HTTPS_PROXY`、`ALL_PROXY` 和空 `NO_PROXY`，避免 Windows 大小写不敏感的环境块出现重复键；随机
loopback relay 凭据只短暂存在于 control request，且在最终 shell 启动前删除。

Windows native sandbox 执行计划会把固定版本、固定 SHA-256 的 curl-for-win 放在 shell `PATH` 首位；bypass
和 `danger-full-access` 保留用户原本的 curl。该构建使用 LibreSSL，
不会调用 restricted token 下不可用的 Schannel 默认凭据。Electron main 在降权前读取桌面账号可见的 Windows
系统 CA，把它们与随包 Mozilla CA bundle 合成运行时信任快照，并通过 `CURL_CA_BUNDLE` 交给 shell；Windows
沙箱只获得这个 PEM 文件的读取权，不会递归放开数据目录。只读 `_curlrc` 仍通过 `--ca-native` 补充沙箱账号
自身可见的 Windows `ROOT`/`CA` 证书库。`curl.exe`、配置、Mozilla CA bundle、上游许可证和构建元数据一同
进入 release，并在打包后重新校验。系统 `C:\Windows\System32\curl.exe` 不会被修改。

## 状态转换与失败

| 状态 | 含义 | 可用操作 |
| --- | --- | --- |
| `not-installed` | 无有效状态文件 | 安装 |
| `ready` | 所有身份、ACL、隐藏项、防火墙规则和 WFP 对象通过 read-back | 卸载 |
| `needs-repair` | 状态损坏、版本变化或系统对象漂移 | 修复、卸载 |
| `unsupported` | 非 Windows x64 | 无 |
| `unavailable` | 桌面构建缺少 sidecar | 无 |

WFP 对象缺失或被禁用、隔离探测失败、代理端口无法完整占用、配置了上游代理、路径无法由 NTFS ACL
表达、sidecar 协议不匹配或 supervisor 无法打开时，执行都失败，不进入宿主 shell。存在 active run 时，
修复和卸载同样 fail closed，要求先终止命令。

## 构建与验证

- CI 在一次性 `windows-2025` runner 上执行 rustfmt、Windows-target clippy、Rust tests，以及真实受限
  身份、私有 read-only workspace 的既有子项、已有 workspace 文件写入、protected root、带
  `Everyone:Modify` 的未授权外部目录、offline/online 出站、认证代理、临时 ACL 回收和共享父目录不变的 smoke
  test。仅在 GitHub 托管的临时机器上切换防火墙配置，全部关闭后重测 TCP、UDP 和代理认证，
  并移除一条 WFP 规则验证命令被拒绝和修复恢复。测试结束后恢复原配置并卸载测试身份。
- release 的 Windows job 从锁定的 `Cargo.lock` 构建 MSVC release binary；
- before-pack 复制 binary、Apache-2.0 license、NOTICE 和 SHA-256 metadata；
- after-pack 再校验完整文件清单、哈希、协议、版本和 sidecar `version` 输出；
- TypeScript 单测覆盖 provider、fail-closed policy、IPC manager、native bridge、代理认证与端口占用。
- `pnpm test:windows-sandbox` 运行真实宿主进程树测试，覆盖桌面继承、stdio/中文 cwd/退出码、UTF-8 代码页继承与中文输出、
  根命令提前退出、
  launcher 被杀、owner 正常退出与崩溃、跨登录挂起子进程的 Job 继承；受限 token 的实际启动测试验证私有桌面，
  不修改机器账户或防火墙；
- Windows 上先运行 `pnpm build:windows-sandbox`，再运行 `pnpm test:integration packages/desktop-runtime/test/integration/adapters/tool`。
  集成测试消费打包目录中的 release helper，覆盖 provider 分流、失败不回退、创建期间立即停止、跨回合与运行中心停止，
  并通过 `pnpm dev` 启动 Electron，以原生窗口句柄验证用户桌面、可见性和消息响应；不做样式截图。

现有 smoke test 不会覆盖 UAC UI 和完整网络逃逸矩阵；这些场景仍应在可丢弃的 Windows VM
中作为发布门禁。交叉编译只能验证 Win32 binding 和类型完整性。

## 设计依据

- [Microsoft：Assigning a process to a job at creation time](https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812)
- [Microsoft：chcp 与子进程代码页](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/chcp)
- [OpenAI：Building a safe, effective sandbox to enable Codex on Windows](https://openai.com/index/building-codex-windows-sandbox/)
- [OpenAI Codex：windows-sandbox-rs/token.rs](https://github.com/openai/codex/blob/main/codex-rs/windows-sandbox-rs/src/token.rs)
- [Microsoft：CreateRestrictedToken](https://learn.microsoft.com/en-us/windows/win32/api/securitybaseapi/nf-securitybaseapi-createrestrictedtoken)
- [Microsoft：UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)
- [Microsoft：Application Layer Enforcement](https://learn.microsoft.com/en-us/windows/win32/fwp/application-layer-enforcement--ale-)
- [Microsoft：FwpmFilterAdd0](https://learn.microsoft.com/en-us/windows/win32/api/fwpmu/nf-fwpmu-fwpmfilteradd0)
- [Microsoft：New-NetFirewallRule](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule)
