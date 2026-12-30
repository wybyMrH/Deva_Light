# Deva Light

**Deva Light** = Developer's Traffic Light，开发者的红绿灯。

桌面端 AI 编程助手状态监控工具，实时显示 OpenCode、Codex、Claude Code 和 Cursor 的运行状态。

<p align="center">
  <img src="docs/images/icon.png" alt="Deva Light 图标" width="96" />
</p>

<p align="center">
  <img src="docs/images/parallel-040.png" alt="并行灯组模式" width="255" />
</p>

---

## 功能特性

### Windows 监控 WSL 中的 OpenCode 和 VS Code Codex

1. 启动开发用的 WSL 发行版和 Windows 版 Deva Light，进入 **设置 → WSL 监控**。
2. 在对应发行版下点击 **安装 / 修复**，等待状态变为「已连接」。已有 OpenCode 终端执行 `/reload` 或重启，确认终端计数增加。
3. 在 VS Code Remote WSL 的 Codex 插件中开始任务。点击灯组查看每个会话的数据来源、最近活动时间和等待原因。黄灯需要回到原工具处理。

悬停项目灯可查看正在工作的子代理，悬停会话标记只显示该会话的子代理。列表最多显示六行，滚动查看其余名称。子代理结束后静默移除，主会话灯色和通知独立判断。

开启自动更新时，Windows 启动监听会升级已经安装且未修改的 v0.3.0 至 v0.3.3 官方采集器和插件，并保留上一份采集器。旧版 OpenCode 终端需执行 `/reload`。关闭自动更新、手动回滚或自定义组件时，可通过 **设置 → WSL 监控 → 安装 / 修复** 更新。

OpenCode 的助手消息进入重试，或 Codex 报告同一会话和轮次的重连时，并行模式红绿两灯同步闪烁，收纳列表的圆点红绿交替。点击任一亮灯确认后恢复绿灯，任务继续运行。等待操作和最终失败优先显示。Codex 采集器还会只读查询 `logs_2.sqlite` 中最近的流重试警告，按轮次匹配并在恢复进度或超时后清除。原始报错内容不会发往 Windows。只出现在 VS Code 界面、没有写入会话或追踪日志的提示无法检测。

Windows 管理采集器的启动与断线重连，无需手动启动服务或开放端口。OpenCode 2.x 插件使用 WSL 默认用户的 `~/.config/opencode/cli.json`，仅汇报终端当前选中的会话。安装器要求标准 JSON，遇到符号链接或无法解析的配置会停止。插件和程序安装在 `~/.local/share/deva-light`，可在同一面板回滚到上一次安装的版本或卸载组件。卸载后重新加载 OpenCode。

Codex 默认读取 WSL 的 `~/.codex/sessions`。采集器不可用时，Windows 通过 UNC 备用监听 Codex。灰色「失联」表示数据源中断，灯色保留最后一次已知状态。面板的 **复制脱敏诊断** 仅导出连接统计和近期状态变化。没有写入日志的审批、未连接的后台终端和无结束事件的异常退出无法可靠判断。

### 多编辑器监控

| 工具 | 监控方式 | 支持平台 |
|------|----------|----------|
| **Claude Code** | HTTP Hook 事件推送 | Windows / macOS / Linux |
| **Cursor** | HTTP Hook 事件推送 | Windows / macOS / Linux |
| **Codex** | WSL 本地增量采集或 Sessions 文件监听 | Windows / macOS |
| **OpenCode 2.x** | TUI 插件，通过 Unix Socket 汇报 | Windows 监控 WSL x64 |

### 本地 Codex 会话名

单会话先显示项目名，Codex 生成名称或重命名后，灯组、收纳列表和任务栏会在轮询时更新。多个会话共用一盏灯时显示项目名，悬停查看名称或点击并行灯组的角标查看各会话。重新打开任务会再次读取名称。

本地监听按会话 ID 读取 `session_index.jsonl` 中最新的 `thread_name`，缺失时只读查询 `state_*.sqlite` 的 `threads.name`。不使用首条消息作为标题。

### 项目聚合灯组

- 同一 WSL 发行版和用户的 OpenCode 与 Codex 共用项目灯组，其他工具按项目、来源和工具分别显示（本地 / WSL / SSH 分开显示）
- 项目名显示在灯组下方，过长时自动横向滚动，灯组本体**底部对齐**
- 自动识别项目：Git root + `package.json` / `Cargo.toml` / `pyproject.toml` / `tauri.conf.json`
- **无活跃任务时自动隐藏灯组**（仅 `Working` / `Waiting` 时显示）
- 无活跃任务时不强制置顶，避免空转时挡在屏幕最前

### 显示模式

首次升级到 v0.4.0 会切回并行，以后记住 **设置 → 常规** 中的选择。薄荷灰、雾蓝、淡紫、暖杏、珍珠灰五套浅色主题会同步应用到灯和其他窗口。

黄灯表示仍需在原工具处理。点击亮起的黄灯或黄色圆点只停止本次边框闪烁。收纳列表和任务栏优先显示等待最久的项目，后续请求依次排队。并行模式保留原有位置。

| 模式 | 说明 |
|------|------|
| **并行灯组**（默认） | 每个项目各显示一盏灯；多会话时角标显示数量，点击展开会话抽屉 |
| **收纳列表** | 常驻显示项目名和状态灯，失焦只收起展开的子代理，超过四行滚动查看，点击项目名展开活跃子代理 |

**Windows 任务栏**　将灯拖到屏幕底部任务栏左侧，出现虚线预览后松手。左侧被占用或检测不到空位时，灯会停在任务栏上沿。点击名称或数量展开项目，滚轮切换项目后 8 秒恢复优先显示。拖离、右键取消停靠或关闭任务栏吸附即可还原。

<p align="center">
  <img src="docs/images/compact-040.png" alt="收纳列表" width="160" />
  <img src="docs/images/dock-040.png" alt="任务栏单行" width="164" />
</p>

### 并行模式的会话抽屉

- 同一项目多会话时，灯组右上角显示会话数角标
- 点击灯组外壳或项目名展开右侧抽屉
- 会话按优先级排序：🟡 等待操作 > 🟢 工作中 > 🔴 已完成
- 并行模式下可点击会话 chip（C / U / X / O）单独确认

### 跨平台与远程

| 平台 | 支持方式 |
|------|----------|
| **Windows** | 完整 GUI，NSIS/MSI 安装包 |
| **macOS** | 完整 GUI，.app / .dmg 安装包 |
| **Ubuntu/Linux** | Hook-only 模式，转发到远程 GUI |

- WSL 中的 Claude 使用 Hook 转发，OpenCode 和 Codex 使用独立采集器
- 支持配置**多台 SSH 主机**监控远程 Codex 会话
- 灯组左上角来源标签：`本地` / `WSL` / `SSH` / `远程`

---

## 状态说明

| 状态 | 颜色 | 含义 | 视觉效果 |
|------|------|------|----------|
| **Working** | 🟢 绿色 | AI 正在工作中 | 常亮 |
| **Retrying** | 🔴🟢 红绿 | 正在重试连接 | 同步闪烁，点击确认后绿灯常亮 |
| **Error** | 🔴 红色 | 任务失败 | 闪烁 |
| **Waiting** | 🟡 黄色 | 等待用户操作（权限、命令确认等） | 柔和呼吸频闪 |
| **Done** | 🔴 红色 | 任务已完成 | 常亮 |
| **Idle** | — | 会话空闲，等待首次提示 | 不显示灯组 |

常见触发事件：

- **Working**：`prompt-submit`、`pre-tool-use`、`task_started` 等
- **Waiting**：`permission-request`、`beforeShellExecution`、Cursor `pre-tool-use` 等
- **Done**：`stop`、`task_complete`、`session-end` 等

---

## 安装

### Windows

1. 从 [Releases](https://github.com/wybyMrH/Deva_Light/releases) 下载最新版本
2. 运行 `Deva Light_x64-setup.exe` 安装
3. 首次启动会提示安装 Claude Code / Cursor hooks

### macOS

1. 从 [Releases](https://github.com/wybyMrH/Deva_Light/releases) 下载 `.dmg`
2. 拖拽到 Applications 文件夹
3. 首次运行可能需要在「系统偏好设置 → 安全性与隐私」中允许

### Ubuntu/Linux（Hook-only）

用于 SSH 远程开发场景，Ubuntu 只安装 hook 二进制，事件转发到 Windows/macOS GUI：

```bash
curl -sL https://github.com/wybyMrH/Deva_Light/releases/latest/download/install-ubuntu-hook.sh | bash -s -- http://WINDOWS_IP:17321
```

### 应用内自动更新

1. 空闲时自动检测 GitHub Release 更新并通知，安装前再次确认空闲。
2. 托盘 → **检查更新**，或 **设置 → 关于 → 立即更新并重启**

从 v0.4.1 起，默认使用环境变量或系统代理。更改 **设置 → 关于 → 网络代理** 后保存即可生效。详见 [docs/UPDATER.md](docs/UPDATER.md)。

---

## 使用指南

### 1. 首次配置

1. **启动应用**：双击桌面图标或从开始菜单启动
2. **安装 Hooks**：设置 → **编辑器集成** → 安装 Claude / Cursor 集成
3. **选择显示模式**：设置 → **常规** → 并行灯组 / 收纳列表
4. **正常使用**：在 Claude Code、Cursor 或 Codex 中发起任务，灯组会自动出现

### 2. 灯组交互

| 操作 | 效果 |
|------|------|
| **拖动灯组** | 移动整个悬浮窗 |
| **点击亮起的黄/红灯** | 确认已处理，灯组消失 |
| **点击灯组外壳 / 项目名**（多会话） | 展开 / 收起会话抽屉 |
| **点击角标** | 并行模式下展开会话列表 |
| **右键灯组** | 打开、复制路径、设置、诊断、移除 |
| **右键待机灯**（无任务时） | 设置、检查更新、诊断、退出 |

> 注意：只有**点击亮起的灯珠**才会确认状态；点击项目名或外壳不会误触消除。

### 3. 并行模式多工具

同一项目若同时有 Claude Code、Cursor、Codex 任务：

- 灯组显示综合优先级最高的状态
- 灯组内小 chip 标识各会话：`C` Claude、`U` Cursor、`X` Codex
- chip 颜色对应当前会话状态；黄色 chip 同样有柔和频闪

### 4. 设置面板

| 面板 | 内容 |
|------|------|
| **常规** | 窗口置顶、通知、显示模式、Codex 手动路径 |
| **编辑器集成** | 安装 / 移除 Claude、Cursor hooks |
| **远程连接** | HTTP 绑定地址、局域网转发、SSH 主机列表 |
| **关于** | 版本号、检查更新、日志路径提示 |
| **高级** | 诊断信息、刷新诊断、打开日志目录 |

左下角状态栏显示操作结果；配置与日志目录：`~/.deva_light`（Windows：`%USERPROFILE%\.deva_light`）。

### 5. WSL / SSH 远程 Codex

1. Windows 端运行 Deva Light GUI
2. 设置 → **远程连接** → HTTP Bind 设为 `0.0.0.0`
3. WSL：按提示安装 hook，事件自动转发
4. SSH：添加 `user@host`，需配置密钥认证（非交互 BatchMode）
5. 远程 Codex 会话目录自动发现，支持 `CODEX_HOME` 环境变量

---

## 开发

### 环境要求

- Rust 1.70+
- Node.js 18+
- pnpm / npm

### 本地运行

```bash
git clone https://github.com/wybyMrH/Deva_Light.git
cd Deva_Light
npm install
npm run dev
cargo test
npm run build
```

### 处理应用图标

将设计稿保存为 `src-tauri/icons/icon.png` 后运行（会自动去除白底并生成 `.ico`）：

```bash
python3 scripts/generate_icon.py
```

### 项目结构

```
Deva_Light/
├── src-tauri/          # Tauri Rust 后端
├── src-hook/           # Hook 二进制
├── src/                # WebView 前端
├── scripts/            # 安装脚本与图标生成
├── docs/               # 文档与 README 预览图
└── .github/workflows/  # CI/CD
```

---

## 常见问题

### Q: 灯组不显示？

1. 确认有 **Working / Waiting** 状态的任务（Done 确认后灯组会自动隐藏）
2. 确认 Claude / Cursor hooks 已安装
3. 打开 **设置 → 高级 → 刷新诊断** 查看路径与日志

### Q: 莫名其妙多出几盏灯？

常见原因：

- **不同来源分开显示**：同一仓库在本地与 WSL 各有一盏灯（左上角标签不同）
- **旧版误恢复**：早期版本会从历史 transcript / rollout 恢复已结束任务，重启后出现黄灯

当前版本规则：

- **Cursor**：仅由 Hook 实时推送，不再从 transcript 文件恢复
- **Codex**：仅恢复 10 分钟内仍在写入的 Working 会话，不会把旧任务恢复成黄灯

若仍有残留，点击**亮起的黄/红灯**确认即可清除。

### Q: SSH 能用密码连接吗？

**不能。** 远程 Codex 监控需要后台持续轮询，SSH 使用非交互模式（`BatchMode`），无法弹出密码框。

请在本机配置公钥免密：

```bash
ssh-copy-id -i ~/.ssh/id_ed25519 user@192.168.1.10
```

然后在 Deva Light 中填写相同私钥路径（支持 `~/.ssh/id_ed25519`），点击「测试」验证。

### Q: 点击灯组后灯消失了？

黄/红灯需要**明确点击亮起的灯珠**才会确认。若仍意外消失，请检查是否点到了灯珠本身。

### Q: 灯组没有对齐？

项目名换行时，灯组本体应底部对齐。若版本较旧请更新到最新 Release。

### Q: 诊断信息为空？

请使用 **设置 → 高级** 面板；主窗口右键「诊断」会直接打开该面板。

### Q: WSL / SSH 转发不工作？

1. 确认 Windows GUI 正在运行
2. 确认 HTTP Bind 设置为 `0.0.0.0`
3. SSH 需配置密钥认证；多台主机在 **设置 → 远程连接** 中分别添加

---

## License

MIT License — 详见 [LICENSE](LICENSE)
