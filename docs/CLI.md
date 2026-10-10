# DailyFlow CLI 参考（AI 必读）

> 本文档面向 **AI agent**。读完即可用 CLI 完成对 DailyFlow 的全部操作，无需任何 GUI。
> `dailyflow help` 默认输出便于阅读的分组文本；`dailyflow help --json` 输出机器可读帮助。其他命令输出**单行 JSON**：`{"ok":true,"data":...}` 或 `{"ok":false,"code":"...","error":"..."}`；exit code 0=成功，1=失败。失败时优先依据 `code` 做程序化处理，不要依赖中文 `error` 文本。

## 0. 可执行文件位置

- 开发调试：从仓库根目录运行 `.\src-tauri\target\debug\dailyflow.exe`
- 发布版：安装后在 PATH 中，直接 `dailyflow <cmd>`
- 数据文件：`%APPDATA%\com.dailyflow.app\data.json`（可用环境变量 `DAILYFLOW_HOME` 重定向）

⚠️ 若 GUI 正在运行，CLI 修改会**实时同步**到界面与便签（约 1 秒内），无需任何额外操作。

> **启动行为**：`dailyflow` 带任何子命令参数 → CLI 模式（无窗口，秒进秒出）；无参数（双击 exe）→ 启动 GUI；显式 `dailyflow gui` → 从终端/脚本启动图形界面。在终端里查帮助请用 `dailyflow help`，不要裸敲 `dailyflow`（会弹窗）。

## 1. 命令速查表

### 任务 / 日程（三种类型）

| kind | 含义 | date 语义 |
|---|---|---|
| `normal`（默认） | 短期待办 / 日程 | 归属日：当天做，做完结案 |
| `deadline` | 截止任务 | **截止日**：必须在这天前（含）完成，列表显示剩余天数 |
| `goal` | 长期任务 / 目标 | 可选目标日（`--date ""` 可无日期）：常驻「长期目标」区直到完成 |

```bash
dailyflow task add "<标题>" [--kind normal|deadline|goal] [--date D] [--start T] [--end T] [--quadrant q1|q2|q3|q4] [--repeat none|daily|weekly|monthly] [--remind T|off] [--priority low|normal|high] [--tags a,b] [--notes "备注"] [--project PROJECT_ID] [--parent TASK_ID]
dailyflow task list [today|week|all|overdue|goal|deadline|q1|q2|q3|q4|open|YYYY-MM-DD|<关键词>] [--tag X] [--project PROJECT_ID]
dailyflow task goals              # = list goal
dailyflow task get <id>
dailyflow task edit <id> [--title S] [--kind K] [--date D] [--start T] [--end T] [--quadrant q1|q2|q3|q4] [--repeat none|daily|weekly|monthly] [--remind T|off] [--priority P] [--tags A] [--notes S] [--project PROJECT_ID|none] [--parent TASK_ID|none]
dailyflow task done <id>          # 完成
dailyflow task undone <id>        # 取消完成
dailyflow task toggle <id>        # 切换
dailyflow task delete <id>
dailyflow task move <id> <date>   # 改期
dailyflow task clear-done [date]  # 清理已完成
```

- goal 类型 `--date` 可省略（无目标日）；`task edit <id> --date ""` 可清掉目标日。
- 设置 `--start` 时默认在该时间提醒；用 `--remind 14:00` 指定提醒时间，`--remind off` 关闭。提醒由运行中的桌面应用发送，关闭应用时不会触发。
- 改动 `--start` 时，原本与开始时间相同的提醒会随之移动；已关闭或单独设置的提醒保持原样。应用当天晚启动时会补发尚未发送的当天提醒。
- `--repeat daily|weekly|monthly` 设置重复；完成一次后保留已完成记录并生成下一次。月重复按创建时的日号安排，月底没有该日时使用当月最后一天；逾期完成时跳到下一个未来日期。
- 取消刚完成的重复任务时，未改动的下一次实例会一并撤回；已编辑或完成的下一次实例会保留。
- `task list today` 只显示 normal/deadline 中属于今天的任务（长期目标不掺进来，另有 `list goal`）。
- `day today` 的返回额外带 `goals_open`（进行中的长期目标数），并把这些目标附在 tasks 尾部，方便 AI 一并播报。
- `task list week` = 今天起 7 天内（不含过去逾期；逾期用 `list overdue`）。
- 四象限含义：`q1` 重要且紧急、`q2` 重要不紧急、`q3` 不重要但紧急、`q4` 不重要不紧急。旧任务默认 `q2`。
- `created_at`/`completed_at` 为**本地时间**（无时区后缀），格式 `YYYY-MM-DDTHH:MM:SS`。

### 习惯打卡

打卡习惯独立于任务。事件型习惯（如睡觉、吃药）只记录完成/未完成，无需目标和单位。数量和时长习惯需要设置目标值；达到目标才算完成，低于目标但大于 0 会记录为部分完成，不计入连续记录。

```bash
dailyflow habit add "喝水" --metric count --target 8 --unit 杯 \
  --schedule daily --remind 10:00,14:00,18:00
dailyflow habit add "阅读" --metric duration --target 30 --unit 分钟 \
  --schedule weekdays:1,3,5 --start today
dailyflow habit add "睡觉" --metric event --schedule daily --remind 23:00
dailyflow habit list [--archived]
dailyflow habit today [date]
dailyflow habit check <id> [--value N] [--date D] [--note S]
dailyflow habit uncheck <id> [--date D]
dailyflow habit history <id> [--from D] [--to D]
dailyflow habit edit <id> [--title S] [--metric event|count|duration] [--target N] \
  [--unit U] [--schedule R] [--start D] [--remind T,T] [--notes S]
dailyflow habit archive <id>
dailyflow habit delete <id>
dailyflow habit unarchive <id>
```

- `--schedule` 支持 `daily`、`every:N`、`weekdays:1,3,5`、`monthly:31`。每月不存在指定日期时跳过该月。
- `habit check` 指定过去的计划日期时会保留实际打卡时间并标记为补打；同一计划日重复执行会更新完成值，并保留每次输入记录。
- 历史统计同时提供正常连续和含补打连续；周期、目标或启停状态的修改从次日生效，历史计划不重算。
- 每个习惯可以配置多个提醒时间；当天达到目标后，剩余提醒自动取消。提醒由运行中的桌面应用发送。
- 事件型执行 `habit check <id>` 即完成，`habit uncheck <id>` 撤销；数量和时长类型必须提供 `--value`。事件型只允许 0/1，不存在部分完成。

### 作息打卡

作息记录以入睡日期归档。凌晨 06:00 前开始的睡眠默认归入前一天晚上，支持跨午夜和补录。

```bash
dailyflow sleep add "夜间作息" --bedtime 23:00 --wake 07:00 \
  --remind-bedtime 22:30 --remind-wake 07:00
dailyflow sleep list
dailyflow sleep today [date]
dailyflow sleep start <id> [--date D]
dailyflow sleep wake <id> [--date D]
dailyflow sleep log <id> --date D --asleep YYYY-MM-DDTHH:MM \
  --wake YYYY-MM-DDTHH:MM [--note S]
dailyflow sleep history <id> [--from D] [--to D]
dailyflow sleep edit <id> [--title S] [--bedtime HH:MM] [--wake HH:MM]
dailyflow sleep archive|unarchive <id>
dailyflow sleep delete <id>
```

- `sleep start` 记录实际入睡时间，`sleep wake` 记录起床时间；两者都有时才算完成。
- `sleep log` 用于补录完整睡眠区间，系统会计算睡眠时长并保留备注。
- 作息提醒使用系统通知；作息项目可以分别设置入睡提醒和起床提醒。

### 项目

```bash
dailyflow project add "发布移动端版本" [--description "完成首个公开版本"]
dailyflow project list [--archived]
dailyflow project get <project_id>
dailyflow project edit <project_id> [--name "新名称"] [--description "项目说明"]
dailyflow project archive|unarchive <project_id>
dailyflow project delete <project_id>
```

- 项目 ID 使用 `p_xxxxxx`；项目是可选组织层，任务仍保留自己的日期和四象限。
- 新任务可用 `--project <project_id>` 归属项目；`--parent <task_id>` 建为子任务，并继承上级任务所属项目。
- 编辑时 `--parent none` 将任务移动到项目根层级；根任务用 `--project none` 移出项目。子任务不能单独改到其他项目。
- 删除仍有关联任务或可撤销记录的项目会被拒绝；归档会保留项目及其任务。
- 有子任务的任务不能删除；清理已完成任务时，仍含未清子任务的父任务会保留。
- 完成父任务前必须先完成所有后代子任务；新增未完成子任务或恢复子任务时，上级任务会自动恢复未完成状态。
- 重复任务不允许拥有子任务；重复任务的下次实例会沿用同一项目和上级任务。

### 桌面便签

```bash
dailyflow note add "<内容>" [--title T] [--color yellow|green|blue|pink|purple|dark]
dailyflow note list
dailyflow note edit <id> [--title T] [--body S] [--color C]
dailyflow note delete <id>
dailyflow note show <id>          # 显示便签窗口（GUI 运行时）
dailyflow note hide <id>          # 隐藏
dailyflow note pin <id> on|off    # 置顶
```

### 查询 / 汇总

```bash
dailyflow day [date]    # 某天总览：任务列表 + 完成/待办数 + 星期
dailyflow stats [date]  # 全局统计：总数/完成/逾期/便签数
dailyflow matrix [date|all]  # 未完成任务的四象限汇总；默认今天，all 表示全部日期
dailyflow dump          # 完整 data.json（适合 AI 快速了解全部状态）
dailyflow undo          # 撤销最近一次删除操作（恢复被删除的任务/便签）
dailyflow help          # 命令速查（文本）
dailyflow help --json   # 机器可读帮助（JSON）
dailyflow version
```

### 今日悬浮窗

```bash
dailyflow widget show|hide   # 显示/隐藏桌面右上角的今日待办悬浮窗
dailyflow widget pin on|off  # 悬浮窗置顶开关（默认置顶，类似输入法悬浮窗）
```

### 主题与外观

```bash
dailyflow theme <preset>                                # 切换主题预设
dailyflow theme <preset> --light                        # 切换预设并启用浅色
dailyflow theme <preset> --overrides '{"--accent":"#ff5722"}'   # 切换 + 覆盖 CSS 变量
```

- 可选 preset：`classic-dark` / `classic-light` / `refined-minimal`（精致留白）/ `glassmorphism`（玻璃拟态）/ `warm-journal`（暖色手账）
- overrides 为 CSS 变量 → 值 的 JSON，如 `{"--accent":"#ff5722","--radius":"18px"}`；传空串 `{}` 清空自定义
- GUI 的 🎨 面板可实时预览逐变量取色，导出/导入主题 JSON 与此处的 overrides 格式一致

## 2. 参数格式

### 日期 `D`（宽松）

| 输入 | 含义 |
|---|---|
| `today` / `今天` | 今天 |
| `tomorrow` / `明天` | 明天 |
| `yesterday` / `昨天` | 昨天 |
| `+3` / `-1` | 3 天后 / 1 天前 |
| `mon`…`sun` / `周一`…`周日` | 下一个周 X |
| `2026-09-04` | 指定日期 |

### 时间 `T`（宽松）

`9` → 09:00 · `930` → 09:30 · `9:30` → 09:30 · `9点半` → 09:30 · `下午3点一刻` → 15:15 · `18点` → 18:00

不传 `--start` 的任务 = 全天待办；传了 = 有具体时间的日程。

提醒时间可用相同格式；留空或 `off` 表示不提醒。

## 3. 典型 AI 工作流

### 场景 A：用户说「帮我安排明天上午开周会，下午 2 点提醒我交报表」

```bash
dailyflow task add "团队周会" --date tomorrow --start 10:00 --end 11:00 --tags work
dailyflow task add "提交周报表" --date tomorrow --start 14:00 --priority high
```

### 场景 A2：用户说「我下周五要交论文，还有个健身计划要坚持」

```bash
dailyflow task add "论文终稿" --kind deadline --date fri --priority high
dailyflow task add "每周健身 3 次" --kind goal --tags 健康
```

### 场景 B：用户说「看看我今天还剩什么」

```bash
dailyflow day today
# → 把 data.pending 与 tasks 中 done=false 的项总结给用户
```

### 场景 C：用户说「把体检改到周五，加个高优先级」

```bash
dailyflow task list 体检          # 关键词查找，拿到 id
dailyflow task edit t_xxx --date fri --priority high
```

### 场景 D：用户说「给我桌面加个便签：周三下午 3 点拿快递」

```bash
dailyflow note add "周三 15:00 拿快递" --color yellow
dailyflow task add "拿快递" --date wed --start 15:00   # 顺手建个任务提醒
```

### 场景 E：每日总结（AI 定时执行）

```bash
dailyflow stats today
dailyflow task list overdue
# → 汇总生成日报给用户
```

## 4. 行为约定（给 AI 的注意事项）

1. **幂等谨慎**：`task add` 会直接创建，建议先 `task list <关键词>` 查重。
2. **ID 是唯一句柄**：所有 edit/done/delete 都用 `t_xxxxxx` / `n_xxxxxx` 形式的 id。
3. **错误处理**：收到 `{"ok":false,"code":"...","error":...}` 时把 error 转述给用户，并依据 code 判断是否可重试；不要对同一条命令盲目重试超过 1 次。
4. **便签显示**：`note add` 默认 visible=true；GUI 运行中会立即弹出到桌面。
5. **批量操作**：逐条执行即可，CLI 每次运行 <50ms。
6. **改期语义**：`task move <id> tomorrow` = 保留时间改日期。
7. **时间冲突**：CLI 目前不校验冲突；AI 添加日程前可先 `day <date>` 检查当天安排。
