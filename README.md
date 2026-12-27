# 信息差雷达工具包（info-gap-radar-kit）

## 是什么

信息差雷达帮你从公开渠道里找出**可行动的变现信息差**：逐条核验来源、按硬性规则打分，只留下少量有具体步骤、符合你自身条件的机会卡。

- **轻量模式**：一段提示词，任何能联网的 AI 都能跑，输出 Markdown 机会卡和筛选表格。
- **完整模式**：配合零依赖的 Python 命令行，生成**卡片 / 表格 / 知识图谱三合一**的单文件离线看板。知识图谱把机会和你的能力、笔记、渠道、约束连起来，方便看出哪些机会能复用你已有的东西。

所有示例数据都已脱敏，仅用于演示。

## 给 Muse 或 Grok Bot 试跑

把下面这段发给能读取仓库、执行 Python 的 Bot。检索和核验来源由 Bot 完成，CLI 负责校验数据和生成看板。

> 拉取 https://github.com/Mingo-318/info-gap-radar 的 main 分支，先读根目录 SKILL.md。在仓库根目录运行 `python -B -m unittest discover -v`，再用 `python radar_cli.py demo --out radar.html` 试跑。确认有 3 张示例卡、1 张优先提案、14 个节点和 20 条关系。报告警告和看板路径，不把示例当作真实机会。试跑通过后，先问我首次配置的 4 个问题，等我回答再做真实扫描。

如果系统仅提供 `python3`，替换命令中的 `python`。只能联网聊天的 Bot 可直接使用 [PROMPT_LITE.md](PROMPT_LITE.md)。

## 3 步快速开始

1. **先看效果**：用浏览器直接打开 `radar-demo.html`（或运行 `python3 radar_cli.py demo` 重新生成）。
2. **初始化工作区**：

   ```bash
   python3 radar_cli.py init --dir ./workspace
   ```

3. **让 AI 助手按 `SKILL.md` 工作**：先回答 4 个引导问题生成你的 `policy.json`，然后每轮扫描后运行：

   ```bash
   python3 radar_cli.py validate --dir ./workspace
   python3 radar_cli.py render --dir ./workspace
   ```

   打开 `workspace/radar.html` 查看结果。

只想用聊天 AI？把 `PROMPT_LITE.md` 整段复制过去即可。

## CLI 命令速查

只需要 Python 3.8 或更高版本，不需要安装任何第三方库。

| 命令 | 作用 |
| --- | --- |
| `python3 radar_cli.py init [--dir ./workspace] [--force]` | 从 `examples/` 初始化 `policy.json`、`cards.json`、`graph.json`、`state.json`；已有文件默认不覆盖，`--force` 才会重置 |
| `python3 radar_cli.py validate [--dir ./workspace] [--strict]` | 校验 4 个 JSON 文件，逐条列出错误；有错误时退出码为 1 |
| `python3 radar_cli.py render [--dir ./workspace] [--out radar.html] [--skip-validate]` | 先校验，通过后生成单文件离线 HTML，并输出卡片数、优先提案数、图谱节点 / 边数和文件大小 |
| `python3 radar_cli.py demo [--out radar-demo.html]` | 用示例数据校验并生成演示看板 |

校验内容包括：

- JSON 语法与必填字段；
- 卡片 `id` 不重复，`score` 等于 `score_breakdown` 各项之和且不超过各维度上限；
- `score` 与 `tier` 对应（80–100 优先提案 / 60–79 讨论候选 / ≤59 不建卡）；
- 可选字段 `key_claims_verified`、`needs_paid_tools`、`has_actionable_steps`、`red_line_hit` 只能填写 JSON 布尔值 `true` 或 `false`，不使用时省略字段；
- 未知核验状态或 `key_claims_verified: false` 时最高 69 分。未核实或部分未核实也受此限制，只有这两种状态显式标记 `key_claims_verified: true` 时可例外放行并给出警告；
- `source_url` 与补充来源链接格式；
- 图谱节点 ID 唯一、`type` 属于 capability / note / opportunity / channel / constraint、没有悬空边、opportunity 节点的 `cardId` 存在于 `cards.json`；
- `state.json` 的窗口格式、`seen_ids`、`runs` 和 `feedback_log`。

警告不会导致失败；加 `--strict` 可把警告也视为错误。

`render` 在目标目录写完并关闭临时文件后，才原子替换看板。校验、写入或替换失败时，已有看板保持原样，标准错误会提示“旧看板未更新”及其路径。

## 轻量模式 vs 完整模式

| | 轻量模式 | 完整模式 |
| --- | --- | --- |
| 需要什么 | 任何能联网的 AI | 能读写文件、运行 Python 的 AI 助手或你自己 |
| 来源 | 任意公开渠道，不要求 X / Twitter 接口 | 同左，另可接入你有权限的搜索接口 |
| 输出 | Markdown 机会卡 + 筛选表格 | `cards.json` / `graph.json` + 三合一 `radar.html` |
| 去重与历史 | 靠对话上下文或你自己的笔记 | `state.json` 的 `seen_ids` 与扫描窗口 |
| 质量检查 | 按提示词中的规则自查 | `validate` 强制校验 |

## 目录结构

```
info-gap-radar-kit/
├── SKILL.md            # 通用技能说明：首次 4 问、双档模式、评分护栏、反馈闭环
├── PROMPT_LITE.md      # 可直接复制给任何联网 AI 的精简提示词
├── README.md           # 本说明
├── radar_cli.py        # 零依赖命令行工具
├── template.html       # 三合一看板模板
├── radar-demo.html     # 示例数据生成的演示看板
└── examples/
    ├── policy.example.json
    ├── cards.example.json
    ├── graph.example.json
    └── state.example.json
```

## 如何接入 AI 助手

- **Claude Code**：把整个目录放到 `~/.claude/skills/info-gap-radar/`。
- **Codex、Cursor 等支持 SKILL.md 的助手**：放到对应的技能目录。
- **WorkBuddy、豆包工作台等支持自定义 Skill 的产品**：导入本目录或压缩包。
- **ChatGPT、Gemini、Claude、Grok 等聊天窗口**：使用 `PROMPT_LITE.md`。

## 数据字段说明

- 卡片中的“与你的匹配”使用字段 `fit_for_user`。看板也能读取旧版数据中的同义字段。
- 图谱节点类型：`capability`（能力与资产）、`note`（记住的方法与笔记）、`opportunity`（机会，通过 `cardId` 关联卡片）、`channel`（渠道与交付形态）、`constraint`（约束与风险）。

## 数据与隐私

- 所有数据都保存在你本地的工作区文件中，看板是单个离线 HTML 文件，不上传任何内容。
- 示例数据是虚构的通用画像，来源链接均为公开页面，卡片内容标注了“示例”。
- 分享你自己的看板或数据前，请先检查其中是否包含个人经历、账号、客户信息或其他不希望公开的内容。
- 雷达只做信息整理与建议，不保证任何收入；机会是否采用、是否对外联系，由你自己决定。
