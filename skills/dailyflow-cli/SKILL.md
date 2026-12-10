---
name: dailyflow-cli
description: 当 DailyFlow 已安装，且用户要求查询或修改项目、任务、日程、目标、习惯打卡、作息打卡、桌面便签、提醒、悬浮窗或主题设置时，使用 DailyFlow CLI 完成操作。
---

# 使用 DailyFlow CLI

用户要求操作 DailyFlow 数据时使用本技能。CLI 与桌面应用共用本地数据。普通数据操作无需启动图形界面。

## 直接执行

- 用户的请求、常用命令格式和已知参数足以构造命令时，直接执行；不要为了例行确认而先运行 `help`、重复查询数据或询问用户。
- 只有在命令语法未知、CLI 不可用或命令失败时，才查看 `dailyflow help`；若能访问项目仓库，也可查阅 `docs/CLI.md`。不同版本说明不一致时，以已安装 CLI 的帮助输出为准。
- 始终传入命令或子命令。直接运行 `dailyflow` 可能会打开图形界面；查询帮助请使用 `dailyflow help`。
- `dailyflow help` 默认输出可读文本；需要机器可读帮助时用 `dailyflow help --json`。其他命令输出 JSON，检查进程退出码和 `ok` 字段（0 表示成功，1 表示失败）。若 `ok: false`，根据错误检查语法或参数，修正后最多重试一次；不要原样重复失败命令。
- 如果找不到 `dailyflow`，先确认用户是否正在 DailyFlow 仓库中，并能否使用仓库内已构建的可执行文件。否则说明需要安装 CLI 或将其加入 `PATH`；用户未要求时，不要自行安装软件或改用图形界面操作。

## 用户需求到命令

先将用户的自然语言请求归入对应分类，再直接运行对应命令。只有命令需要 ID 而上下文没有可用 ID 时，才先查找目标。

### 查询与分析

| 用户需求 | 命令 |
| --- | --- |
| 看今天或某天的完整安排 | `dailyflow day today` 或 `dailyflow day <日期>` |
| 查看未完成、未来一周或逾期任务 | `dailyflow task list open`、`dailyflow task list week`、`dailyflow task list overdue` |
| 查看截止事项、长期目标或指定日期任务 | `dailyflow task list deadline`、`dailyflow task list goal`、`dailyflow task list <日期>` |
| 按关键词查找任务，或查看某任务详情 | `dailyflow task list "<关键词>"`；`dailyflow task get <任务ID>` |
| 查看统计或四象限矩阵 | `dailyflow stats [<日期>]`；`dailyflow matrix [<日期或 all>]` |
| 导出完整数据或查询版本 | 用户明确需要完整数据时运行 `dailyflow dump`；查询版本用 `dailyflow version` |

### 任务与日程

| 用户需求 | 命令 |
| --- | --- |
| 新增待办或日程 | `dailyflow task add "<标题>" [--date <日期>] [--start <时间>] [--end <时间>] [--priority <优先级>] [--tags <标签列表>] [--notes "<备注>"] [--project <项目ID>] [--parent <上级任务ID>]` |
| 新增截止事项 | `dailyflow task add "<标题>" --kind deadline --date <日期>` |
| 新增长期目标 | `dailyflow task add "<标题>" --kind goal [--date <日期>]` |
| 设置提醒或重复规则 | 新增时用 `dailyflow task add "<标题>" [--remind <时间或 off>] [--repeat <规则>]`；编辑时用 `dailyflow task edit <任务ID> [--remind <时间或 off>] [--repeat <规则>]` |
| 完成、恢复或切换任务状态 | `dailyflow task done <任务ID>`、`dailyflow task undone <任务ID>`、`dailyflow task toggle <任务ID>` |
| 改期或修改任务内容 | `dailyflow task move <任务ID> <日期>`；编辑用 `dailyflow task edit <任务ID> [--title "<标题>"] [--date <日期>] [--start <时间>] [--end <时间>] [--kind <类型>] [--quadrant <象限>] [--priority <优先级>] [--tags <标签列表>] [--notes "<备注>"] [--repeat <规则>] [--remind <时间或 off>] [--project <项目ID或 none>] [--parent <上级任务ID或 none>]` |
| 删除任务、清理已完成任务或撤销删除 | `dailyflow task delete <任务ID>`、`dailyflow task clear-done [<日期>]`、`dailyflow undo [<被删项目ID>]` |

### 项目

| 用户需求 | 命令 |
| --- | --- |
| 管理项目或查看项目任务 | `dailyflow project add "<名称>"`、`dailyflow project list`、`dailyflow project get <项目ID>`、`dailyflow project edit <项目ID>`、`dailyflow project archive <项目ID>`、`dailyflow project delete <项目ID>` |
| 将任务归入项目或添加子任务 | `dailyflow task add "<标题>" --project <项目ID>`；`dailyflow task add "<标题>" --parent <上级任务ID>`；按项目筛选用 `dailyflow task list all --project <项目ID>` |

### 习惯打卡

| 用户需求 | 命令 |
| --- | --- |
| 管理习惯打卡 | `dailyflow habit add "<名称>" [--metric event|count|duration] [--target N] [--unit U] [--schedule daily|every:N|weekdays:1,3,5|monthly:31] [--start D] [--remind HH:MM,HH:MM]`；查询用 `dailyflow habit list`、`dailyflow habit today`、`dailyflow habit history <习惯ID>` |
| 完成、撤销或补打习惯 | 事件型直接用 `dailyflow habit check <习惯ID> [--date D] [--note "<记录>"]`；数量/时长型增加 `--value N`；撤销用 `dailyflow habit uncheck <习惯ID> [--date D]` |
| 修改、停用、恢复或删除习惯 | `dailyflow habit edit <习惯ID> [--title S] [--metric event|count|duration] [--target N] [--unit U] [--schedule R] [--start D] [--remind T,T] [--notes S]`；停用/恢复用 `habit archive|unarchive <习惯ID>`；删除用 `habit delete <习惯ID>` |

### 作息打卡

| 用户需求 | 命令 |
| --- | --- |
| 管理作息打卡 | `dailyflow sleep add "<名称>" --bedtime HH:MM --wake HH:MM [--remind-bedtime T,T] [--remind-wake T,T]`；查询用 `dailyflow sleep list`、`dailyflow sleep today`、`dailyflow sleep history <作息ID>` |
| 记录作息 | 入睡用 `dailyflow sleep start <作息ID> [--date D]`，起床用 `dailyflow sleep wake <作息ID> [--date D]`；完整补录用 `dailyflow sleep log <作息ID> --date D --asleep YYYY-MM-DDTHH:MM --wake YYYY-MM-DDTHH:MM [--note S]` |
| 修改、停用、恢复或删除作息 | `dailyflow sleep edit <作息ID> [--title S] [--bedtime HH:MM] [--wake HH:MM] [--remind-bedtime T,T] [--remind-wake T,T]`；停用/恢复用 `sleep archive|unarchive <作息ID>`；删除用 `sleep delete <作息ID>` |

### 便签、悬浮窗与主题

| 用户需求 | 命令 |
| --- | --- |
| 查看或新建便签 | `dailyflow note list`；`dailyflow note add "<内容>" [--title "<标题>"] [--color <颜色>]` |
| 修改或删除便签 | `dailyflow note edit <便签ID> [--title "<标题>"] [--body "<内容>"] [--color <颜色>]`；`dailyflow note delete <便签ID>` |
| 显示、隐藏或置顶某张便签 | `dailyflow note show <便签ID>`、`dailyflow note hide <便签ID>`、`dailyflow note pin <便签ID> on` 或 `dailyflow note pin <便签ID> off` |
| 显示、隐藏或置顶今日悬浮窗 | `dailyflow widget show`、`dailyflow widget hide`、`dailyflow widget pin on`、`dailyflow widget pin off` |
| 切换主题或自定义主题变量 | `dailyflow theme <预设> [--light] [--overrides '<JSON>']` |

用户给出名称而命令需要 ID 时，先查询以取得 ID；只有多个匹配项且上下文无法判断时才询问用户。若上下文已有准确 ID，直接执行。新增请求直接创建，不默认查重。

## 参数说明

- `<任务ID>` 和 `<便签ID>` 必须使用 CLI 返回的 ID，例如 `t_a1b2c3`；不要用标题代替 ID 执行修改或删除。
- 项目 ID 使用 `p_xxxxxx`。子任务通过 `parent_id` 形成树并继承上级任务的项目；子任务不能单独归到其他项目。
- 完成父任务前需先完成全部子任务；新增未完成子任务或恢复子任务时，上级任务会自动恢复未完成状态。删除有子任务的任务会失败，清理时仍含未完成子任务的父任务会保留。
- `normal` 表示普通任务或日程，`deadline` 表示有截止日期的事项，`goal` 表示长期目标；目标日期可选。`--kind` 可用 `normal`、`deadline`、`goal`；`--quadrant` 可用 `q1` 到 `q4`；`--repeat` 可用 `none`、`daily`、`weekly`、`monthly`；`--priority` 可用 `low`、`normal`、`high`。便签颜色可用 `yellow`、`green`、`blue`、`pink`、`purple`、`dark`。
- `task list` 的常用范围有 `today`、`week`、`all`、`overdue`、`goal`、`deadline`、`open`、`q1` 至 `q4`，也可以传日期或关键词。
- CLI 还支持这些等价别名：`task list ls`、`task delete del/rm`、`task undone undo`、`task clear-done cleardone`；项目根命令可写作 `project` 或 `projects`，便签根命令可写作 `note` 或 `sticky`，项目和便签的列表命令支持 `ls`。
- 四象限汇总除了 `dailyflow matrix` 外，还支持 `dailyflow quadrants`；顶层帮助和版本也支持 `--help`/`-h`、`--version`/`-v`。顶层 `dailyflow undo` 用于撤销删除，`task undo <任务ID>` 则是取消该任务的完成状态，两者含义不同。
- 日期常用格式包括 `today`、`tomorrow`、`+3`、星期名称和 `YYYY-MM-DD`；时间常用格式包括 `9`、`930`、`9:30` 和 `09:30`。完整格式及本地化写法以 `dailyflow help` 和 `docs/CLI.md` 为准。
- `--tags` 接收逗号分隔的标签；`--tag` 是查询过滤条件。`task add` 的标题是位置参数，其余设置通过选项传入。
- 习惯指标有三种：`event` 只记录完成/未完成（如睡觉、吃药），省略 `--value` 即完成；`count` 记录数量；`duration` 记录时长。数量和时长必须提供 `--value`，达到目标才算完成，低于目标会记录为部分完成且不计入连续记录。
- 习惯周期可用 `daily`、`every:N`、`weekdays:1,3,5`、`monthly:31`。过去的计划日使用 `--date` 会标记为补打；修改周期、目标或指标从次日生效，历史记录保留。多个 `--remind` 时间用逗号分隔，当天完成后剩余提醒取消。
- 作息记录按 `sleep_date`（入睡所属的晚上）归档。凌晨 06:00 前入睡默认归入前一天晚上；`sleep start` 与 `sleep wake` 分别记录实际入睡和起床，只有两者都有才算完成。`sleep log` 用于补录跨午夜区间，`--asleep` 和 `--wake` 必须使用完整日期时间；返回数据包含睡眠时长和备注。
- 相对日期按用户所在地的当前日期和通常语义解析；CLI 支持该表达时直接传入。只有日期含义无法合理判断且会导致不同结果时才追问。

## 谨慎修改数据

- 对明确指定且目标清楚的删除请求，直接执行 `task delete`、`note delete` 或 `task clear-done`，无需再次向用户确认。只有目标或清理范围不明确时才追问；不要把未请求的清理当作附带操作。
- 对明确指定的习惯或作息删除请求，分别执行 `habit delete <习惯ID>` 或 `sleep delete <作息ID>`；这会同时删除关联的打卡/睡眠记录。若用户只是暂时停止，使用 archive，不要删除。
- 删除项目前先移出关联任务，并处理指向这些任务的撤销记录；归档会保留项目及其任务。删除父任务前先查看并处理其子任务。
- 按当前 shell 的引用规则，将标题、备注等用户文本作为带引号的参数传入。不要把未经信任的文本拼接进可执行命令。
- 任务设置 `--start` 后，默认会在该时间提醒。用户不需要提醒时，使用 `--remind off`。只有桌面应用运行时才会发送提醒。
- 完成重复任务后，CLI 会创建下一次任务。除非用户另有要求，不要再手动创建重复项。
- `note add` 默认会显示便签；若图形界面正在运行，便签可能会立即出现在桌面上。只有用户要求调整窗口状态时，才使用悬浮窗或便签的 show、hide、pin 命令。
- CLI 不支持拖动或缩放等桌面交互。遇到这类要求时，应说明需要在图形界面中操作，不要声称已通过 CLI 完成。

## 汇报结果

每次修改后都要检查 JSON 返回结果。根据返回的事项、日期或 ID 告知用户具体改动。如果结果缺失或含义不明确，应说明不确定性，不要声称操作成功。回答时避免复述与请求无关的私人任务或便签内容。

汇报面向人类阅读：不要直接罗列任务 ID、习惯 ID、作息 ID 等内部标识，也不要复制原始 JSON；使用名称、日期、时间和实际结果组织成简洁、清晰的说明。只有用户明确需要排查、继续操作或引用对象时，才补充对应 ID。
