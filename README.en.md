# Info Gap Radar

[中文](README.md) · [Try the live demo](https://mingo-318.github.io/info-gap-radar/?lang=en) · [Copy the chat prompt](PROMPT_LITE.en.md) · [Agent instructions](SKILL.en.md)

**“I have five hours a week, a small budget and some web development experience. Which customer problem could I test this weekend?”**

Give a web-enabled AI your skills, constraints and goals. Get a short list of opportunities with original sources, evidence gaps, risks and one small experiment for each. Unverified key facts cap a score at 69/100. A scan can return zero cards.

![English demo with a scored opportunity and first test](docs/demo-en.png)

## Try it without installing anything

1. Open the [demo](https://mingo-318.github.io/info-gap-radar/?lang=en). The three cards are fictional examples. Expand one to inspect the scoring and evidence.
2. Choose **Copy AI prompt** and paste it into a chat with web search. Answer the four questions. The assistant searches and verifies sources. The static demo does not access your accounts or run a live search.
3. Reply with a decision such as “Explore IG-001” or “Skip IG-002 because I cannot afford the tools.” Continue in the same conversation to keep that context.

## Keep a private dashboard

Choose **Copy bot setup** in the demo for an agent with file access and Python, or send it this message.

```text
Clone https://github.com/Mingo-318/info-gap-radar (main) and read SKILL.en.md.
Ask the four setup questions. Wait for my answers, then run python radar_cli.py init --blank in a fresh workspace.
Verify each source. Send the English brief in chat and attach the rendered HTML.
Save my feedback and use it in the next scan. Keep my workspace private.
```

The tool uses Python 3.8+ and the standard library. Run these commands from the repository root. Use python3 where needed.

```sh
python radar_cli.py demo --out demo.html
python radar_cli.py init --blank
```

Open `demo.html?lang=en` in your browser or use the language button. Ask your agent to populate the four JSON files in `workspace/` before running a real scan.

```sh
python radar_cli.py fetch --sources hn,github,ph,rss --hours 72
python radar_cli.py validate
python radar_cli.py brief --lang en
python radar_cli.py render
```

`fetch` is opt-in: it pulls recent public signals from Hacker News (Show/Ask HN), GitHub, Product Hunt and any RSS/Atom URLs listed in `policy.json["feeds"]`, deduplicates them against your history, and saves raw candidates to `workspace/candidates.json` for your agent to verify and score.

Open `workspace/radar.html`. The dashboard uses your browser language by default. Switching languages changes the interface and demo content. Your own text stays in its original language. Use the **Review** modal in the header to inspect your active pipeline, score calibration, skip reasons and real-world ROI. `brief --lang en` and `review --lang en` output English reports directly, while validation diagnostics and stored status codes remain in Chinese for compatibility.

## Review what you actually chose & earned

Browser decisions and optional notes stay local until you copy them to your agent or pass them to the CLI. Replace the IDs below with your own.

```sh
python radar_cli.py feedback --text "Explore IG-001; Skip IG-002: Needs paid tools"
python radar_cli.py outcome --card IG-001 --stage won --hours 4 --cost 0 --revenue 250 --currency USD --note "First paid project"
python radar_cli.py review --days 7 --lang en
python radar_cli.py render
```

The review counts decisions, including changes on the same card, over calendar days in UTC+8, and highlights your active pipeline (Adopt / Explore), score calibration, dimension preference signals, and real-world hours/cost/revenue totals. Replaying the same decision without a new reason does not add a record. Use `brief --date YYYY-MM-DD` for an earlier report. Repeated primary URLs (ignoring tracking parameters, trailing slashes and `twitter.com`/`x.com` host differences) trigger warnings, not automatic deletion.

## Privacy and development

All offline commands (`init`, `validate`, `render`, `brief`, `feedback`, `outcome`, `review`, `demo`) never touch the network. Only the explicit `fetch` command requests public APIs/feeds, without sending your profile or private workspace files. Your AI provider receives the context you share with it. Each HTML file contains the full workspace data, including history, profile and feedback. Do not publish it. Use one writer at a time. Feedback updates two files with rollback on ordinary write failures, without a crash-proof transaction.

Run `python -B -m unittest discover -v` for tests. To change the UI, use Node 22.12+ and run `npm ci` then `npm run build` inside `web-src`. From the repository root, run `python radar_cli.py demo` to refresh the sample.

## Inspiration and acknowledgments

Thank you to [@JasperDai999](https://x.com/JasperDai999) for sharing [a prompt for teaching Muse to learn from X every day](https://x.com/JasperDai999/status/2136398224428859744) (in Chinese). The article inspired Info Gap Radar’s approach to daily searches, scoring ideas against personal goals, organizing candidates into cards and reviewing feedback regularly.

We adapted that approach to help solo founders find business opportunities that fit their skills, time and budget. We redesigned the scoring criteria and built a workflow for multiple AI assistants, a data validator, an interactive offline dashboard and a knowledge graph.

## License

[MIT License](LICENSE) · Copyright (c) 2026 Mingo-318
