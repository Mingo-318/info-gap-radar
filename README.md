# 信息差雷达 · Info Gap Radar

**[在线体验](https://mingo-318.github.io/info-gap-radar/?lang=zh)** · [English](README.en.md) · [Live demo in English](https://mingo-318.github.io/info-gap-radar/?lang=en) · [复制提示词](PROMPT_LITE.md)

**我每周只有 5 小时，会做网站，预算 300 元。最近有哪些真实需求，值得我先找一个客户验证？**

信息差雷达把这类问题交给联网 AI。每条入围机会都要列出原始链接、核验依据、风险和第一步。关键事实未核实，最多得 69 分。没有合适的机会，就报告零新增。

## 直接在聊天里试

1. 打开 **[完整提示词](PROMPT_LITE.md)**，点代码块右上角的复制按钮。
2. 粘贴到能联网的 Grok、ChatGPT、Claude 或 Gemini，回答关于技能、时间预算、目标和红线的四个问题。
3. 收到简报后，可以回复「深入 IG-001」或「跳过 IG-002，预算不够」。在同一对话里继续扫描。

无需下载、安装或配置 API Key。若助手无法联网，请让它说明限制，别把推测当作已核验的机会。

![信息差雷达示例看板，展示来源核验、评分、个人匹配和第一步](docs/demo.png)

## 保存自己的看板

**先看示例**　[直接打开在线体验](https://mingo-318.github.io/info-gap-radar/?lang=zh)，或[下载单文件演示](https://github.com/Mingo-318/info-gap-radar/raw/refs/heads/main/radar-demo.html)，保存后用浏览器打开。三张卡都是虚构示例。顶部可以切换中英文，自己的卡片内容保持原文。展开详情可以检查评分和来源，也可以切换到表格或知识图谱。

**有能操作文件的 Bot**　把下面的指令发给能读 GitHub 和运行 Python 的 Muse、Grok Bot 等助手。完整流程见 [SKILL.md](SKILL.md)。

```text
请拉取 https://github.com/Mingo-318/info-gap-radar 的 main 分支，先读根目录的 SKILL.md。
先问我四个配置问题，等我回答。在新目录用 python radar_cli.py init --blank 初始化。
联网检索并逐条核验来源，不凑数。校验通过后，在聊天正文发本期简报，附上新生成的离线看板。
用 feedback 保存我的决定，用 review 复盘。不要上传我的私有工作区。
```

联网助手负责检索、事实核验和打分。Python 工具在本地检查规则、记录反馈和生成 HTML。浏览器若限制脚本，可先读静态预览。图谱和筛选需要在允许脚本的浏览器里打开。

## 在命令行体验一次完整流程

需要 Python 3.8+，只用标准库。以下命令在仓库根目录执行，系统仅提供 `python3` 时将 `python` 替换为 `python3`。

```bash
python radar_cli.py init --dir workspace/trial
python radar_cli.py brief --dir workspace/trial
python radar_cli.py feedback --dir workspace/trial --text "深入 EX-001；保留 EX-002"
python radar_cli.py feedback --dir workspace/trial --card EX-003 --action 跳过 --reason "需要额外预算"
python radar_cli.py review --dir workspace/trial --days 7
python radar_cli.py render --dir workspace/trial
```

打开 `workspace/trial/radar.html` 查看结果。示例中的两张部分未核实卡片会触发警告。重复导入相同决定不会增加记录。

## 开始自己的雷达

1. 运行 `python radar_cli.py init --blank`。默认目录是 `workspace/`，已有文件不覆盖。已有示例工作区时，换一个新目录，后续命令都传同一个 `--dir`。
2. 让助手按 [SKILL.md](SKILL.md) 填写画像、扫描来源和更新数据。运行 `python radar_cli.py validate`，通过后用 `python radar_cli.py brief` 看最新一期，或用 `python radar_cli.py render` 生成 `workspace/radar.html`。
3. 看板默认显示最近一期。选择“全部日期”找历史卡。在看板标记后，可直接补充一句原因（可选），再点“复制反馈给助手”，发给原助手，或把内容传给 `feedback --text`。本地标记只暂存在浏览器中。写回工作区后重新运行 `render`。
4. 运行 `python radar_cli.py review` 看近七天的反馈次数、比例、评分校准、待跟进机会和常见跳过原因。同一张卡从“深入”变成“采用”算两次决定。按北京时间统计，包含今天。调整筛选规则前请先确认原因。

升级前请先复制旧看板尚未同步的标记。新版按看板路径、卡片来源和原状态识别本地标记，避免不同工作区的同编号卡片互相影响。已写入 JSON 的历史记录可直接沿用。

## CLI 命令速查

| 命令 | 作用 |
| --- | --- |
| `python radar_cli.py init [--blank] [--dir ./workspace] [--force]` | 默认复制示例，加 `--blank` 可从空白画像和空历史起步，初始化 `policy.json`、`cards.json`、`graph.json`、`state.json`；已有文件默认不覆盖，`--force` 才会重置 |
| `python radar_cli.py fetch [--dir ./workspace] [--sources hn,github,ph,rss] [--hours 72]` | 显式联网采集公开源（HN / GitHub / Product Hunt / 自定义 RSS），按历史 `seen_ids` 与已有卡片自动去重，仅写入 `candidates.json` 待核验 |
| `python3 radar_cli.py validate [--dir ./workspace] [--strict]` | 校验 4 个 JSON 文件，逐条列出错误；有错误时退出码为 1 |
| `python3 radar_cli.py render [--dir ./workspace] [--out radar.html] [--skip-validate]` | 先校验，通过后生成单文件离线 HTML，并输出卡片数、优先提案数、图谱节点 / 边数和文件大小 |
| `python radar_cli.py brief [--date YYYY-MM-DD] [--lang zh\|en]` | 按报告日期输出 Markdown 简报（含摘要统计、个人匹配与已标记状态）。默认按最后一次运行日期，没有运行记录时取最新卡片日期 |
| `python radar_cli.py feedback --text "采用 IG-001；跳过 IG-002：预算不足"` | 批量记录决定，支持每条附带原因。编号未知、重复或动作无效时整批拒绝 |
| `python radar_cli.py feedback --card IG-001 --action 深入 --reason "已有客户需求"` | 写入单卡状态和反馈原因 |
| `python radar_cli.py outcome --card IG-001 --stage 已成交 --hours 4 --cost 0 --revenue 800 --note "首单成交"` | 记录实战阶段（验证中 / 已成交 / 暂停 / 已放弃）、耗时、成本与真实收益 |
| `python radar_cli.py review [--days 7] [--lang zh\|en]` | 汇总近期反馈、评分校准、维度偏好信号、实战投入收益、待跟进机会与高频跳过原因，不修改配置 |
| `python3 radar_cli.py demo [--out radar-demo.html]` | 用示例数据校验并生成演示看板 |

校验内容包括：

- JSON 语法与必填字段；
- 卡片 `id` 不重复，`score` 等于 `score_breakdown` 各项之和且不超过各维度上限；
- `score` 与 `tier` 对应（80–100 优先提案 / 60–79 讨论候选 / ≤59 不建卡）；
- 可选字段 `key_claims_verified`、`needs_paid_tools`、`has_actionable_steps`、`red_line_hit` 只能填写 JSON 布尔值 `true` 或 `false`，不使用时省略字段；
- 未知核验状态或 `key_claims_verified: false` 时最高 69 分。未核实或部分未核实也受此限制，只有这两种状态显式标记 `key_claims_verified: true` 时可例外放行并给出警告；
- 主来源和补充链接格式。跨卡主来源相同会提示编号，比较时忽略大小写、末尾斜杠、常见跟踪参数（如 UTM / `fbclid` / `gclid` 及 X 分享参数 `s`、`t`）和锚点，保留业务参数，不会自动删卡；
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
info-gap-radar/
├── SKILL.md            # 通用技能说明：首次 4 问、双档模式、评分护栏、反馈闭环
├── PROMPT_LITE.md      # 可直接复制给任何联网 AI 的精简提示词
├── README.md           # 本说明
├── radar_cli.py        # 零依赖命令行工具
├── template.html       # 三合一看板模板
├── radar-demo.html     # 示例数据生成的演示看板
├── test_radar_cli.py   # CLI 回归测试
├── web-src/            # 看板前端源码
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

## 修改和验证

运行 `python -B -m unittest discover -v`。修改前端时使用 Node 22.12+，在 `web-src/` 依次运行 `npm ci`、`npm run build`，回到根目录运行 `python radar_cli.py demo` 同步示例。普通使用无需构建。

## 数据与隐私

- 离线命令（`init` / `validate` / `render` / `brief` / `feedback` / `outcome` / `review` / `demo`）绝不联网；只有显式执行 `fetch` 时才访问公开接口或你在 `policy.json["feeds"]` 中配置的 RSS/Atom 地址，且不会发送任何个人画像或私有数据。交给在线助手的内容会进入对应平台。完整 HTML 内含画像、历史卡片与反馈记录，即使当前只显示一期，也请勿公开发布。
- 同一工作区请一次只让一个助手写入。反馈按文件分别替换，第二次写入失败时尝试回滚，断电或强制终止不保证两个文件同时更新。
- 示例数据是虚构的通用画像，来源链接均为公开页面，卡片内容标注了“示例”。
- 分享你自己的看板或数据前，请先检查其中是否包含个人经历、账号、客户信息或其他不希望公开的内容。
- 雷达只做信息整理与建议，不保证任何收入；机会是否采用、是否对外联系，由你自己决定。

## 灵感来源与致谢

感谢 [@JasperDai999](https://x.com/JasperDai999) 分享的《[让 Muse 每天自己刷 X 进化：一套可直接复制的养成提示词](https://x.com/JasperDai999/status/2136398224428859744)》。文章中让 Muse 每天检索新方法、按个人目标打分、整理成候选卡片并定期复盘反馈的做法，启发了信息差雷达。

我们把这套方法用在一人公司寻找商业机会的场景中，围绕个人技能、时间和预算重新设计了评分维度，并开发了适配多种 AI 助手的工作流、数据校验工具、离线交互看板和知识图谱。

## 开源协议

[MIT 许可证](LICENSE) · Copyright (c) 2026 Mingo-318
