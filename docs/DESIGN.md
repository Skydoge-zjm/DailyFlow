# DailyFlow 设计文档

> AI 驱动的每日日程管理工具 —— Windows 桌面应用 + 常驻桌面便签 + 供 AI 调用的 CLI。

## 1. 核心理念

**AI 可以通过 CLI 管理日程数据。** 任务、便签内容和主要显示开关可由 CLI 操作；窗口拖动、缩放等桌面交互仍由 GUI 完成：

- 任务和便签的增删改、标签、统计等操作都有对应 CLI 命令。
- AI（如 Claude / ChatGPT 的 agent）拿到 `CLI.md` 后，不依赖任何私有 API，直接用 `dailyflow.exe <cmd>` 完成所有操作。
- CLI 与 GUI 共享同一份数据文件；GUI 轮询文件变更并刷新外部修改。

```
┌──────────────┐   CLI 调用    ┌────────────────┐   变更轮询    ┌──────────────┐
│   AI Agent   │ ───────────▶ │  dailyflow.exe │             │              │
│ (Claude 等)  │              │  (CLI / headless)            │   GUI 窗口   │
└──────────────┘              └───────┬────────┘             │  (主窗口 +   │
                                      │ 读写                  │   桌面便签)  │
                                      ▼                      └──────▲───────┘
                              ┌────────────────┐   事件通知     │
                              │   data.json    │ ──────────────┘
                              │  (唯一数据源)   │  (约 1s 检查)
                              └────────────────┘
```

## 2. 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| 外壳 | **Tauri 2**（Rust） | 体积小、内存低、原生窗口控制（无边框/置顶/透明）成熟，适合便签 |
| 前端 | **原生 TS + Vite**（无框架） | 界面不复杂，避免框架开销；CSS 手写设计系统 |
| 存储 | **单个 JSON 文件** `data.json` | 对 AI 最友好——CLI 可直接 `cat` 检查；带原子写+滚动备份 |
| CLI | **同一 exe 的子命令** `dailyflow.exe <cmd>` | 零分发成本，AI 用绝对路径即可调用 |
| 托盘 | tauri tray feature | 常驻 + 显示/隐藏主窗口/便签 |

## 3. 数据模型（`data.json`）

存放位置：`%APPDATA%/com.dailyflow.app/data.json`。v1/v2/v3/v4 数据加载时迁移到 v5。文件包含 schema 版本；不支持的版本或未知字段会被拒绝读取以保护数据。新增字段时必须递增版本并实现迁移。

```jsonc
{
  "version": 5,
  "tasks": [
    {
      "id": "t_a1b2c3",              // 唯一 ID（t_ 前缀 + 6 位随机）
      "project_id": "p_a1b2c3",       // 可选项目归属
      "parent_id": null,               // 可选上级任务；子任务继承项目归属
      "title": "写周报",
      "notes": "",                    // 补充说明
      "kind": "normal",               // 任务类型：normal 短期待办 | deadline 截止任务 | goal 长期目标
      "quadrant": "q2",               // q1 重要且紧急 | q2 重要不紧急 | q3 不重要但紧急 | q4 不重要不紧急
      "repeat": "none",               // none | daily | weekly | monthly；完成后生成下一次
      "repeat_day": null,              // 月重复锚定日（如 31 日；短月使用月末）
      "repeat_parent_id": null,        // 自动生成的下一次实例指向上一次任务 ID
      "remind_at": "09:30",            // 可选，本地提醒时间；默认跟随 start
      "reminded_at": null,             // 当天已提醒时间，避免重复通知
      "date": "2026-09-04",          // normal=归属日；deadline=截止日；goal=可选目标日（""=无）
      "start": "09:30",              // 可选，HH:MM
      "end": "10:00",                // 可选
      "done": false,
      "priority": "normal",          // low | normal | high
      "tags": ["work"],
      "created_at": "2026-09-04T08:00:00Z",
      "completed_at": null
    }
  ],
  "projects": [
    {
      "id": "p_a1b2c3",
      "name": "发布移动端版本",
      "description": "完成首个公开版本",
      "archived": false,
      "created_at": "...",
      "updated_at": "..."
    }
  ],
  "notes": [                         // 桌面便签（sticky note）
    {
      "id": "n_a1b2c3",
      "title": "备忘",
      "body": "多喝水\n下午 3 点开会",
      "color": "yellow",             // yellow | green | blue | pink | purple | dark
      "x": 1600, "y": 120,          // 屏幕坐标（记忆位置）
      "w": 260, "h": 220,
      "pinned": false,               // 是否置顶
      "visible": true,
      "created_at": "...",
      "updated_at": "..."
    }
  ],
  "settings": {
    "theme": "dark",                 // dark | light | auto
    "sticky_opacity": 0.92,
    "autostart": false,
    "widget_policy": "last_state",   // always | last_state | manual
    "onboarding_completed": true
  }
}
```

v4 包含 `habits` 与 `habit_records`。v5 另外包含 `sleep_plans` 与 `sleep_records`，用于保存目标作息、跨午夜睡眠区间、补录标记和备注。习惯保存规则历史，规则版本包含生效日期、开始日期、周期、指标目标和启停状态；记录保存计划日期、当前累计值、实际记录时间、补打标记以及多次输入明细。习惯周期支持每天、每 N 天、指定星期和每月指定日期。

设计要点：

- **三种任务类型**（`kind` 字段）：
  - `normal` 短期待办：归属于某天，当天做完即结案；
  - `deadline` 截止任务：date 是截止日，列表显示「剩 N 天」，逾期红色告警；
  - `goal` 长期目标：常驻「长期目标」区（绿色条），date 可空，不参与逾期统计、不混入今日列表。
- **三种组织维度**：日期回答何时做，四象限回答优先级，项目回答任务共同推进什么结果。项目是可选容器，任务可用 `parent_id` 继续拆分成树；子任务沿用上级任务的项目归属。
- **一切皆任务**：日程 = 有 `start/end` 的任务；待办 = 无时间的任务。模型统一，CLI 简单。
- **时间用纯字符串**（`YYYY-MM-DD` / `HH:MM`），避免时区序列化坑，AI 也最容易生成。
- **便签位置持久化**，重启后回到原位。
- 写入策略：原子写（临时文件 + rename），写入前把旧文件滚动备份到 `backups/`（保留最近 10 份）。CLI 与 GUI 同时写也不会丢数据（短临界区，写频率低）。

## 4. CLI 协议（AI 的操作面）

统一形式：`dailyflow.exe <command> [args] [--flags]`。完整命令清单、参数、返回格式和工作流示例统一维护在 [`CLI.md`](CLI.md)，避免重复清单与实际 CLI 分叉。

- 所有命令输出单行 JSON；成功退出码为 0，失败为 1。
- 日期与时间支持 `today`、`tomorrow`、`+1`、`mon` 和 `YYYY-MM-DD` 等格式，由 Rust 解析。
- 带参数启动进入 CLI；无参数启动 GUI；显式 `dailyflow gui` 启动图形界面。

### AI 工作流示例

```
dailyflow.exe task add "团队周会" --start 10:00 --end 11:00 --tags work
dailyflow.exe task add "review PR #42" --priority high
dailyflow.exe task done t_a1b2c3
dailyflow.exe note add "明天带伞" --color blue
dailyflow.exe day today
```

## 5. GUI 设计

### 5.1 主窗口（920×640，可缩放）

- 顶栏：日期大字 + 农历式点缀（周几）、今日进度环、主题切换。
- 左侧：**今日任务列表**（时间线分组：早上/下午/晚上/无时间；完成划线动画；优先级色条）。
- 右侧：**周视图迷你日历**（7 列，任务点密度着色）+ 快速添加框（自然语言提示，如「明天 9 点 开会」——解析交给 AI，GUI 只做简单拆分）。
- 底部状态栏：数据文件路径、上次同步时间、CLI 提示。
- 无传统菜单栏；左下角小按钮弹出便签管理。

### 5.2 桌面便签（sticky note 窗口）

- 每条便签 = 一个独立 Tauri 窗口：**无边框、半透明（透明度 0.92）、置顶可切换、可拖拽、可缩放**。
- 彩色纸质质感（6 色），圆角 + 细腻阴影，顶部窄工具条（图钉/变色/关闭），正文区直接编辑。
- 内容变更即写回 data.json；CLI 修改时实时刷新。
- 托盘菜单可「新建便签」「显示全部/隐藏全部」。

### 5.3 视觉系统

- 字体：`Segoe UI Variable` / 系统栈；中文回退微软雅黑。
- 深色主题默认：底色 `#14161a`，卡片 `#1d2026`，主色 **暖橙 `#ff9f43`**（日程感、有活力），辅色青 `#4ecdc4`。
- 优先级色：high `#ff6b6b` / normal `#ff9f43` / low `#7f8fa6`。
- 动画克制：完成划线 0.3s、列表项进出 0.2s、便签弹出 0.15s scale。
- 圆角统一 10px，卡片阴影 `0 2px 12px rgba(0,0,0,.25)`。

### 5.4 悬浮窗 Claude Code 对话

- 悬浮窗保留待办列表布局。底部输入收到自然语言后展开为整窗对话，点顶部下箭头或按 Esc 折叠。
- Claude Code CLI 由主应用进程在后台启动并恢复多轮会话。Claude 直接调用 PATH 上的 DailyFlow CLI，读写应用数据；GUI 沿用现有数据文件同步机制更新任务。
- 受限会话仅开放 `dailyflow` Bash 工具，关闭 hook、MCP、插件和项目自动配置。会话和进程状态只在主应用运行期间保留，登录凭据由本机 Claude Code 管理。
- 批量修改及删除先询问用户；确认后由 Claude 直接执行 CLI 命令。任务编辑和完成操作遵循 `skills/dailyflow-cli/SKILL.md`。
- 实现位置为 `src/widget-chat.ts`、`src-tauri/src/widget_chat.rs` 及 `src-tauri/src/widget_chat/claude.rs`。

## 6. Rust 模块划分

```
src-tauri/src/
├── main.rs            # 进程入口
├── lib.rs             # CLI 分流、Tauri 生命周期和后台任务
├── cli.rs             # 参数校验、兼容分发和 JSON 输出
├── command.rs         # CLI/Tauri 共用的类型化内部命令
├── error.rs           # 统一错误码与结构化错误响应
├── domain/            # 领域规则，按任务/项目/便签/设置/查询拆分
│   ├── mod.rs         # Ctx、共享辅助函数与测试
│   ├── task.rs        # 任务、重复、提醒和撤销相关操作
│   ├── project.rs     # 项目与任务树
│   ├── note.rs        # 桌面便签与悬浮窗状态
│   ├── settings.rs    # 主题与悬浮窗设置
│   └── queries.rs     # 日视图、统计、矩阵和 dump
├── store.rs           # 跨进程锁、JSON 加载、原子保存和备份
├── model.rs           # Task / Note / Settings / Data + serde
├── timeparse.rs       # 日期、时间和本地时间格式化
├── commands.rs        # Tauri commands（前端 ↔ 后端）
├── windows.rs         # 悬浮窗和便签窗口
└── tray.rs            # 托盘菜单与事件
```

**CLI 模式判定**：程序带参数启动 → 走 CLI（不创建任何窗口，秒进秒出）；无参数 → 启动 GUI；`gui` 子命令显式启动 GUI。注意：Tauri 打包的 exe 直接跑子命令即可，无需额外二进制。

**GUI 实时性**：后台线程每秒检查 `data.json` 修改时间，并比较 Rust 数据快照；任务、便签内容和设置变化时发送不含撤销历史的界面快照，各窗口按帧合并更新。便签和悬浮窗的位置/尺寸保存不会触发所有窗口刷新。初始界面读取也只解析任务、便签和设置字段。存储写入使用跨进程文件锁，避免 CLI 和 GUI 的并发读改写相互覆盖。

## 7. 前端模块划分

主窗口采用原生 DOM，但按职责拆分为多个可独立维护的视图模块：

```text
src/
├── ui.ts              # 主窗口编排、日期/筛选状态和布局
├── ui-task-card.ts    # 任务卡片、子任务树和行内编辑
├── ui-projects.ts     # 项目工作区与项目树
├── ui-matrix.ts       # 四象限视图
├── ui-metrics.ts      # 统计卡片与进度环
├── ui-calendar.ts     # 周视图日历
└── ui-shared.ts       # DOM 工具、共享类型和四象限工具
```

GUI 和 CLI 的数据操作优先经过 `command.rs` 的类型化命令；为保持旧版 CLI 兼容，尚未迁移的命令仍会走 legacy parser。错误统一返回 `code` 和 `error` 字段，例如：

```json
{"ok":false,"code":"NOT_FOUND","error":"任务不存在: t_xxxxxx"}
```

## 8. 里程碑

1. **M1** 数据层 + CLI 全命令（headless 可独立验收）✅ 本仓库首要交付
2. **M2** 主窗口 UI（今日视图 + 周历 + 快速添加）✅
3. **M3** 便签窗口 + 托盘 ✅
4. **M4** 打磨：主题切换、动画与开机自启 ✅
