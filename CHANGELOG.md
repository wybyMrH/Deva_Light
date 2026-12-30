# Changelog

## v0.4.1 - 2026-12-30

- 本地 Codex 新会话先显示项目名，生成标题或重命名后自动刷新。重新打开任务时再次读取标题。多个会话共用一盏灯时保留项目名。
- 任务栏工作绿灯每 3.2 秒轻柔呼吸一次，悬浮绿灯保持常亮。待处理黄灯和报错红灯每 0.95 秒提醒一次，光晕收在边框内。点击黄灯仍可静音，完成红灯保持常亮。
- 长项目名、会话标题和子代理名会自动往返横滚，窗口尺寸变化时重新计算。系统开启减少动态效果时可手动横滚。
- 修复更新器未使用系统代理的问题。代理设置保存后即可重新检查，连接失败会自动重试。静默更新在下载前和安装前检查是否空闲。
- 若旧版无法连接 GitHub，请从本页下载对应安装包覆盖安装一次。Windows 用户可选择 x64-setup.exe，Mac 用户可选择 universal.dmg。

## v0.4.0 - 2026-12-30

- 首次升级统一使用并行灯组，之后记住手动选择。修复托盘设置和实际布局不一致的问题，调整收纳列表的对齐与滚动空间。
- 新增薄荷灰、雾蓝、淡紫、暖杏、珍珠灰五套浅色主题，灯体、菜单、子代理、设置和资讯页同步切换。
- 收纳和任务栏按等待时间排列黄灯。点击黄灯可停止边框闪烁，项目仍保留黄灯和优先位置。请回到对应工具处理，新问题会再次提醒。
- Windows 支持拖到任务栏左侧预览并停靠，空间不足时贴在上沿。点击名称或数量展开列表，滚轮临时切换项目，拖离或右键可还原。
- 开启自动更新后会升级已安装且未修改的 v0.3.x 官方 WSL 组件。已打开的 OpenCode 终端请执行 `/reload`，让连续提问也能重新触发提醒。

## v0.3.3 - 2026-12-30

- 修复 Windows 版 Codex 恢复会话后，Deva Light 仍跟踪旧日志、漏掉后续任务的问题。现在优先跟踪同一会话的新分段，重启后也能恢复最近的工作状态。
- 沿用现有 WSL 监控方式，已安装 v0.3.2 组件的用户无需重新配置。

## v0.3.2 - 2026-12-30

- 原「收纳单灯」改为常驻项目列表，沿用原显示设置。只显示项目名和状态圆点，按项目数调整高度，超过四行滚动查看。字号增至 15 像素，状态灯增至 12 像素，缩短行距并保留灯旁拖动区域。
- 点击项目名展开活跃子代理，失焦或按 Esc 只收起详情和菜单，列表保持可见。拖动项目名移动窗口，右键打开项目菜单，点击红绿闪烁的圆点确认重试提醒。
- 修复桌面升级后旧采集器漏报 Codex 重连的问题。开启自动更新后会升级已安装且未修改的官方 v0.3.0 / v0.3.1 WSL 组件，保留回滚备份。已打开的旧版 OpenCode 终端请执行 `/reload`。
- 收纳列表的重试圆点改为红绿交替闪烁，补充识别 Codex 流重试日志。并行模式保留完整灯组。

## v0.3.1 - 2026-12-30

- 从 v0.3.0 升级后，请在「设置 → WSL 监控」点击「安装 / 修复」，在 OpenCode 执行 `/reload`，启用新版重试检测。
- OpenCode 重试及 Codex 会话重连时红绿灯同步闪烁。点击亮灯确认后恢复绿色，同一次重试不再打扰。
- 收纳模式点击灯体直接查看项目。每行只显示状态灯和项目名，超过四行可滚动，长名称自动横滚。点击项目名可展开活跃子代理。
- 修复 Windows 缩放导致菜单和抽屉边缘裁切，失去焦点时自动收起。避免后台与手动更新重复安装。

## v0.3.0 - 2026-12-29

- 悬停项目灯或单个会话标记查看活跃子代理，完成后静默收起。
- 更新菜单、设置、会话抽屉和资讯页的浅色主题，将 WSL 监控移到独立设置页。旧测试版用户请在这里重新安装采集器并重新加载 OpenCode。
- Windows 增加 WSL 采集器和 OpenCode 2.x 终端插件。远程连接面板支持安装、修复、回滚、卸载及脱敏诊断。
- 按会话和轮次合并 Codex 分段日志，区分用户中断、异步问题和任务失败。
- 同一 WSL 项目合并展示 Codex 与 OpenCode，等待操作优先于错误，断线时保留最后状态并标注失联。

## v0.2.5 - 2026-07-03

- 修复 Cursor 完成后仍保持绿灯、刷新又被旧 transcript 复活的问题：Cursor `stop` 仅保护等待确认中的黄灯，已工作的会话会回到空闲红灯；手动刷新只恢复 5 分钟内的新 transcript。
- 修复 Cursor 新版确认流程漏检：补齐 `preCompact` hook 安装，并兼容 `afterToolUse`、`beforeMcpExecution` / `afterMcpExecution` 等事件名变体。
- 修复 Claude 启动后普通确认/权限通知被误判为错误红灯的问题：带确认语义的 notification 现在保持 Waiting 黄灯，真实 HTTP/auth/retry 错误仍保持 Error 红灯。

## v0.2.4 - 2026-06-23

- 修复 Windows 上只看到 Codex、Claude/Cursor 失联的问题：hook 事件改为同步发送并记录成功/失败，避免进程退出前后台 POST 被杀掉。
- 修复 Windows + WSL 混用时 Claude/Cursor 本地扫描漏掉 WSL 会话目录；Windows 版现在同时扫描本机与 WSL 的 Claude sessions / Cursor projects。
- 修复 WSL 与 Windows 看到同一个 Codex rollout 时重复亮灯：按 session id + 归一化工作目录去重，并把 WSL UNC 的 Windows 挂载路径归一到同一个项目 key。
- 强化 Codex 等待态识别：`request_user_input`、权限升级、approval/confirmation 字段、顶层 tool call，以及目标模式 `create_goal/update_goal` 都会正确亮黄灯。
- 强化错误态保持：连接重试、HTTP 4xx/5xx、auth/gateway 等错误继续保持红灯，不再被后续完成/停止事件误当成任务结束。

## v0.2.3 - 2026-06-20

- 修复 Claude / Cursor 在本机模式下偶发完全检测不到：启动时会自动确保 Claude hooks 与 Cursor hooks，Claude 未安装时保持 no-op，不再只自动装 Cursor。
- 修复本地 hook 事件被代理或 Windows socket 处理异常吞掉：`src-hook` 对 `127.0.0.1 / localhost / ::1` 强制绕过代理；Windows HTTP 服务对接入连接改回阻塞读写并加超时，避免 `os error 10035` 把 Claude / Cursor 事件打成 502 / 丢失。
- 修复带 token 的本地事件通道回归：hook 现在会从 `runtime.json` 读取 `http_token`，本地 Claude / Cursor hooks 不再因为缺少 `AI_LIGHT_TOKEN` 而失联。
- 新增设置项「自动清理 30 天前缓存」：启动时和运行期间定时清理 `~/.deva_light` 中 30 天前的旧日志行、备份文件与临时缓存，并支持手动立即清理，不会误删当前运行时状态文件。
- 诊断信息细化为独立显示 Claude hooks / Cursor hooks 状态，排查哪条检测链路断了更直接。

## v0.2.2 - 2026-06-17

- 修复 Cursor「Waiting for 1 command to finish / Run in background」不亮黄灯：恢复 v0.1.24 行为，Cursor `preToolUse` 一律映射为 Waiting（黄灯）。
- 修复 Cursor hook 可能阻塞 Agent：hook 改为后台发送事件（fire-and-forget），HTTP 请求 2 秒超时。
- 防止 Cursor 轮间 `stop` 事件误清除进行中的黄灯等待状态。

## v0.2.1 - 2026-06-17

- 修复 Cursor 单任务误显示多条无用会话：subagent/generation UUID 不再单独建灯，transcript 兜底仅恢复 5 分钟内且同项目不重复。
- 修复 Cursor 会话误标为 Claude：hook 与 HTTP 服务端按事件类型和 payload 特征正确识别 Cursor，优先使用 `conversation_id`。
- 修复 Cursor「Run in background」等 shell 确认不再跳黄灯：`preToolUse` 的 shell 类工具恢复为 Waiting（黄灯），Read 等仍保持 Working（绿灯）。

## v0.1.35 - 2026-06-17

- 修复 Cursor 会话几分钟内灯莫名消失：Cursor 每轮 `stop` 不再标为 Done，改为 Idle 并保持灯可见；仅 `session-end` 结束会话。
- 修复 Claude/Cursor 来源误判与清除配置后重装失败：hook 二进制可从应用资源恢复，15 分钟死会话检测保留。
- 修复自动更新：启动 6 秒后检查，循环前刷新配置与代理，更新前弹出系统通知。

## v0.1.29 - 2026-06-14

- 网络代理改为用户可配置：设置 → 关于 → 网络代理，填代理地址（如 http://127.0.0.1:7890），资讯面板和自动更新都会走该代理。移除了 v0.1.27 写死读取 Windows 系统注册表代理的逻辑（该逻辑可能读到过期/错误代理导致访问失败）。资讯改后即时生效，自动更新重启后生效。

## v0.1.28 - 2026-06-14

- 修复打开设置 / 远程连接时卡顿：诊断面板的日志预览从「读取整个日志文件」（日志会增长到数十 MB）改为只读尾部 16KB。
- 保存按钮在未做任何改动时显示为灰色（禁用），编辑后才变蓝可点击；显示模式 / 自动熄灭 / 自动更新这几个即时保存的选项不计入。

## v0.1.27 - 2026-06-14

- 修复频繁卡顿：项目识别（identify_project）改为缓存结果，不再为每个新会话重复跑 git 命令（WSL↔Windows 跨文件系统上 git 很慢，是卡顿主因）。
- 修复静默自动更新不生效：不再因「有活动灯」无限推迟，检测到新版并下载完成后立即静默重启（重启不影响 Cursor/Claude 进程，只重置监控灯）。
- 修复不开 TUN 模式时网络不走代理：启动时读取 Windows 系统代理并应用到所有网络请求（资讯面板 + 自动更新），无需手动设环境变量。

## v0.1.26 - 2026-06-14

- 新增「休息一下」资讯面板：右键灯打开悬浮面板，浏览 newsnow 资讯（知乎 / 微博 / V2EX / IT之家 / Hacker News 等 20 个源），分类浏览、收藏、自选展示哪些平台，点击标题用默认浏览器打开；数据源地址可在设置中改为自部署。
- Cursor 与 Claude Code 在同一项目时现显示为两个独立灯，hover 可见工具来源。
- 修复 Cursor 灯检测不到 / 不灵敏：启动时自动安装 Cursor 钩子，并新增近期 transcript 兜底发现。
- 修复新会话检测慢、点刷新无效：「刷新状态」现在主动扫描并立即点亮新会话。
- 修复 Cursor 跑 Bash 等命令时误判为黄灯，现正确显示为工作绿灯。

## v0.1.25 - 2026-06-13

- 新增静默自动更新：空闲时后台下载新版本并自动安装重启，有 AI 任务进行时推迟；可在「设置 → 关于」关闭。
- 「显示模式」「完成红灯自动收起」改为勾选即保存，不再需要额外点击保存按钮。
- 修复启动 / 保存 / 刷新时弹出 PowerShell 窗口并卡顿：本机模式不再探测局域网 IP，仅局域网转发模式按需探测并在启动时后台预热。

## v0.1.23 - 2026-06-08

- Add normalized agent event and provider capability foundations for Claude, Cursor, and Codex.
- Add pending waiting-action summaries so yellow lights can show why an agent is waiting without exposing sensitive payloads.
- Keep actionable approvals conservative: Codex and Cursor waiting states point users back to the provider instead of showing unsupported approve buttons.
- Improve error detection so auth, retry, connection, and HTTP 4xx/5xx failures stay as flashing red error lights instead of being treated as completed work.
- Surface error and pending-action details in the drawer, diagnostics, and tooltips.
- Add tests for error persistence, provider waiting summaries, and Codex waiting behavior.
