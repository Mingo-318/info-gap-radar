import io
import json
import os
import stat
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import Mock, patch

import radar_cli


class VerificationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name).resolve()
        self.cli("init", 0)
        self.path = self.directory / "cards.json"
        self.cards = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(self.cards[0]["id"], "EX-001")

    def cli(self, command, expected, *flags):
        output = io.StringIO()
        self.stderr = io.StringIO()
        with redirect_stdout(output), redirect_stderr(self.stderr):
            code = radar_cli.main([command, "--dir", str(self.directory), *flags])
        self.assertEqual(code, expected, output.getvalue() + self.stderr.getvalue())
        return output.getvalue()

    def change(self, status, score=82, **flags):
        card = self.cards[0]
        card["score_breakdown"]["变现路径清晰度"] += score - card["score"]
        card.update(verification_status=status, score=score,
                    tier="优先提案" if score >= 80 else "讨论候选", **flags)
        self.path.write_text(json.dumps(self.cards), encoding="utf-8")

    def assert_blocked(self):
        for command in ("validate", "render"):
            with self.subTest(command=command):
                output = self.cli(command, 1)
                self.assertRegex(output, r"\[错误\].*EX-001.*69")
                self.assertNotIn("优先提案 1", output)
        self.assertFalse((self.directory / "radar.html").exists())

    def test_reproduction(self):
        self.change("待核查", key_claims_verified=False)
        self.assert_blocked()

    def test_unknown_without_flag(self):
        self.change("待核查")
        self.assert_blocked()

    def test_verified_but_claims_false(self):
        self.change("已核实", key_claims_verified=False)
        self.assert_blocked()

    def test_cap_boundary(self):
        for status in ("未核实", "部分未核实", "待核查", "已核实"):
            with self.subTest(status=status):
                self.change(status, 69, key_claims_verified=False)
                self.assertRegex(self.cli("validate", 0), r"\[警告\].*EX-001")
                self.change(status, 70, key_claims_verified=False)
                self.assert_blocked()

    def test_documented_exceptions(self):
        for status in ("未核实", "部分未核实"):
            with self.subTest(status=status):
                self.change(status, key_claims_verified=True)
                self.assertIn("key_claims_verified=true", self.cli("render", 0))
                self.assertIn("key_claims_verified=true", self.cli("validate", 1, "--strict"))

    def test_invalid_exceptions(self):
        for status, flag in (("部分未核实", "true"), ("未核实", 1), ("待核查", True)):
            with self.subTest(status=status, flag=flag):
                self.change(status, key_claims_verified=flag)
                self.assert_blocked()

    def test_examples(self):
        output = self.cli("render", 0)
        self.assertTrue((self.directory / "radar.html").is_file())
        self.assertIn("卡片 3 张 · 优先提案 1 张", output)
        strict = self.cli("validate", 1, "--strict")
        self.assertEqual(strict.count("[错误]"), 3)
        for cid in ("EX-002", "EX-003"):
            self.assertIn(f"[警告] cards.json {cid}", output)
            self.assertIn(f"（strict）cards.json {cid}", strict)

    def test_skip_validation_banner(self):
        path = self.directory / "radar.html"
        warning = "当前看板数据未经规则校验，结果仅供参考，请勿直接作为合规提案使用"
        self.cli("render", 0, "--skip-validate")
        skipped = path.read_text(encoding="utf-8")
        banner = skipped.split("<body>", 1)[1].split('<div id="root">', 1)[0]
        self.assertIn('role="alert"', banner)
        self.assertIn(warning, banner)
        self.assertIn("去掉 --skip-validate", banner)
        self.assertIn("重新执行 validate 和 render", banner)

        self.cli("render", 0)
        checked = path.read_text(encoding="utf-8")
        for marker in (warning, "--skip-validate", "data-unvalidated"):
            self.assertEqual(checked.count(marker), 0)

    def test_non_boolean_flags(self):
        for field in ("key_claims_verified", "needs_paid_tools", "has_actionable_steps", "red_line_hit"):
            for value in ("true", "false", 0, 1, None, [], {}):
                self.change("已核实", **{field: value})
                for command in ("validate", "render"):
                    with self.subTest(field=field, value=value, command=command):
                        output = self.cli(command, 1)
                        self.assertRegex(output, rf"\[错误\].*EX-001.*{field}.*布尔")
                        self.assertFalse((self.directory / "radar.html").exists())
            del self.cards[0][field]

    def test_boolean_flags_keep_business_rules(self):
        self.change("已核实", key_claims_verified=True, needs_paid_tools=False,
                    has_actionable_steps=True, red_line_hit=False)
        self.cli("validate", 0)
        self.cli("render", 0)
        for field, value in (("needs_paid_tools", True), ("has_actionable_steps", False),
                             ("red_line_hit", True)):
            with self.subTest(field=field):
                self.change("已核实", **{field: value})
                self.assertIn(field + "=" + str(value).lower(), self.cli("validate", 1))
                self.cards[0][field] = not value

    def test_blank_and_example(self):
        self.assertIn("示例数据", self.cli("validate", 0))
        self.cli("init", 0, "--blank")
        self.assertEqual(len(json.loads(self.path.read_text(encoding="utf-8"))), 3)
        self.cli("init", 0, "--blank", "--force")
        self.cli("validate", 0, "--strict")
        self.assertEqual(json.loads(self.path.read_text()), [])
        self.assertEqual(json.loads((self.directory / "policy.json").read_text(encoding="utf-8"))["profile"], {})
        self.cli("render", 0)
        self.assertIn("本期无新增", self.cli("brief", 0))
        self.assertIn("暂无反馈", self.cli("review", 0))

    def test_duplicate_source(self):
        self.cards[0]["source_url"] = "https://example.org/post?id=1&utm_medium=email"
        self.cards[1]["source_url"] = "https://EXAMPLE.org/post?utm_source=x&id=1#comments"
        self.cards[2]["source_url"] = "https://example.org/post?id=2"
        self.path.write_text(json.dumps(self.cards))
        result = self.cli("validate", 0)
        self.assertRegex(result, r"EX-002.*重复来源.*EX-001")
        self.assertEqual(result.count("重复来源"), 1)

    def test_invalid_report_filters(self):
        self.cli("brief", 1, "--date", "2026-02-30")
        self.cli("review", 1, "--days", "0")

    def test_brief_only_latest_run(self):
        self.cards[0]["report_date"] = "2026-12-26"
        self.path.write_text(json.dumps(self.cards))
        brief = self.cli("brief", 0)
        self.assertNotIn("EX-001", brief)
        self.assertIn("EX-002", brief)
        self.assertIn(self.cards[1]["source_url"], brief)
        self.assertIn("EX-001", self.cli("brief", 0, "--date", "2026-12-26"))
        self.assertIn("本期无新增", self.cli("brief", 0, "--date", "2026-12-28"))

    def test_english_feedback(self):
        self.cli("feedback", 0, "--text", "Explore EX-001; Save EX-002; Adopt EX-003")
        self.cli("feedback", 0, "--card", "EX-001", "--action", "Skip", "--reason", "Cost")
        cards = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual([c["status"] for c in cards], ["跳过", "保留", "采用"])
        self.cli("validate", 0)

    def test_public_demo_isolated(self):
        out = self.directory / "index.html"
        self.change("已核实", title="PRIVATE_WORKSPACE_SENTINEL")
        with redirect_stdout(io.StringIO()):
            self.assertEqual(radar_cli.main(["demo", "--out", str(out)]), 0)
        html = out.read_text(encoding="utf-8")
        self.assertNotIn("PRIVATE_WORKSPACE_SENTINEL", html)
        data, _ = json.JSONDecoder().raw_decode(html.split("window.__RADAR_DATA__ = ", 1)[1])
        for lang in (data, data["demoEn"]):
            self.assertTrue(lang["state"]["example"])
            self.assertEqual([c["id"] for c in lang["cards"]], ["EX-001", "EX-002", "EX-003"])
            self.assertTrue(all(c["example"] for c in lang["cards"]))
        self.cli("render", 0)
        private = (self.directory / "radar.html").read_text(encoding="utf-8")
        self.assertIn("PRIVATE_WORKSPACE_SENTINEL", private)
        self.assertNotIn('property="og:image"', private)

    def test_feedback_and_review(self):
        state = self.directory / "state.json"
        data = json.loads(state.read_text(encoding="utf-8"))
        data["feedback_log"] = [dict(date="2001-01-01", card_id="EX-003", action="深入", reason="旧记录")]
        state.write_text(json.dumps(data))
        self.path.write_text(json.dumps({"cards": self.cards, "extra": 42}))
        self.cli("feedback", 0, "--text", "采用 EX-001；保留 EX-002")
        self.cli("feedback", 0, "--text", "采用 EX-001；保留 EX-002")
        self.cli("feedback", 0, "--card", "EX-002", "--action", "跳过", "--reason", "预算不足")
        self.cli("validate", 0)
        result = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(result["extra"], 42)
        self.assertEqual(result["cards"][1]["status"], "跳过")
        self.assertEqual(len(json.loads(state.read_text(encoding="utf-8"))["feedback_log"]), 4)
        review = self.cli("review", 0, "--days", "7")
        self.assertIn("预算不足", review)
        self.assertIn("采用 1", review)
        self.assertIn("深入 0", review)
        self.assertIn("33.3%", review)

    def test_feedback_failure_no_changes(self):
        state = self.directory / "state.json"
        before = (state.read_bytes(), self.path.read_bytes())
        for text in ("采用 EX-001；跳过 missing", "无效 EX-001", "采用 EX-001；跳过 EX-001"):
            self.cli("feedback", 1, "--text", text)
        replace = os.replace

        def fail_second(src, dst):
            if Path(dst) == state:
                raise PermissionError("locked")
            replace(src, dst)

        with patch("os.replace", side_effect=fail_second):
            self.cli("feedback", 1, "--text", "采用 EX-001")
        self.assertEqual(before, (state.read_bytes(), self.path.read_bytes()))
        self.path.write_text("{")
        self.cli("feedback", 1, "--text", "采用 EX-001")
        self.assertEqual(state.read_bytes(), before[0])
        self.assertEqual(self.path.read_text(), "{")

    def test_readonly_preview(self):
        self.cards[0]["title"] = "A <script>alert(1)</script> & B"
        self.change("已核实")
        self.cli("render", 0)
        html = (self.directory / "radar.html").read_text(encoding="utf-8")
        preview = html.split('<div id="root">', 1)[1].split("</div>", 1)[0]
        self.assertIn("A &lt;script&gt;alert(1)&lt;/script&gt; &amp; B", preview)
        self.assertIn("部分未核实", preview)
        self.assertIn("最小验证一步", preview)
        self.assertEqual(preview.count("<article"), len(self.cards))

    def test_atomic_render(self):
        create = tempfile.NamedTemporaryFile
        replace = os.replace
        old = b"old\x00\xff\r\n"
        for custom in (False, True):
            out = self.directory / ("sub/custom.html" if custom else "radar.html")
            flags = ("--out", str(out)) if custom else ()
            out.parent.mkdir(exist_ok=True)
            other = out.with_suffix(".tmp")
            other.write_bytes(b"unrelated")
            for case in ("validation", "write", "replace", "success"):
                with self.subTest(custom=custom, case=case):
                    self.change("待核查" if case == "validation" else "已核实")
                    out.write_bytes(old)
                    before = set(out.parent.iterdir())
                    opened = []

                    def temporary(*args, **kwargs):
                        f = create(*args, **kwargs)
                        opened.append(f)
                        if case == "write":
                            f.write("partial")
                            f.write = Mock(side_effect=OSError("write failed"))
                        return f

                    def commit(src, dst):
                        self.assertTrue(opened[0].closed)
                        self.assertEqual(Path(src).parent, out.parent)
                        self.assertNotEqual(Path(src), out)
                        self.assertEqual(Path(dst), out)
                        self.assertEqual(out.read_bytes(), old)
                        if case == "replace":
                            raise OSError("replace failed")
                        replace(src, dst)

                    with patch("tempfile.NamedTemporaryFile", temporary), patch("os.replace", side_effect=commit) as swap:
                        self.cli("render", 0 if case == "success" else 1, *flags)
                    self.assertEqual(swap.call_count, int(case in ("replace", "success")))
                    self.assertEqual(set(out.parent.iterdir()), before)
                    self.assertEqual(other.read_bytes(), b"unrelated")
                    if case == "success":
                        self.assertIn(b"EX-001", out.read_bytes())
                        self.assertEqual(len(opened), 1)
                    else:
                        self.assertEqual(out.read_bytes(), old)
                        self.assertIn(str(out), self.stderr.getvalue())
                        self.assertIn("未更新", self.stderr.getvalue())
                        if case != "validation":
                            self.assertIn(case + " failed", self.stderr.getvalue())

    @unittest.skipIf(os.name != "posix", "POSIX file modes only")
    def test_render_new_file_mode(self):
        path = self.directory / "radar.html"
        original = os.umask(0o022)
        try:
            for mask, expected in ((0o077, 0o600), (0o027, 0o640), (0o022, 0o644)):
                with self.subTest(umask=oct(mask)):
                    if path.exists():
                        path.unlink()
                    os.umask(mask)
                    self.assertFalse(path.exists())
                    self.cli("render", 0)
                    self.assertEqual(os.umask(mask), mask)
                    self.assertTrue(path.is_file())
                    self.assertEqual(stat.S_IMODE(path.stat().st_mode), expected)
        finally:
            os.umask(original)

    @unittest.skipIf(os.name != "posix", "POSIX file modes only")
    def test_render_preserves_existing_mode(self):
        path = self.directory / "radar.html"
        for mode in (0o644, 0o640, 0o600):
            with self.subTest(mode=oct(mode)):
                self.cli("render", 0)
                os.chmod(path, mode)
                self.cli("render", 0)
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), mode)
                self.assertIn("EX-001", path.read_text(encoding="utf-8"))

    def make_link(self, link, target):
        try:
            link.symlink_to(target)
        except (PermissionError, NotImplementedError) as exc:
            self.skipTest(f"symlink unavailable: {exc}")
        except OSError as exc:
            if getattr(exc, "winerror", None) != 1314:
                raise
            self.skipTest(f"symlink unavailable: {exc}")

    def test_render_symlink_loop(self):
        link = self.directory / "loop.html"
        self.make_link(link, link.name)
        self.cli("render", 1, "--out", str(link))
        self.assertIn(str(link), self.stderr.getvalue())
        self.assertTrue(link.is_symlink())

    def test_render_preserves_symlink(self):
        target = self.directory / "sub" / "dashboard.html"
        target.parent.mkdir()
        target.write_text("old dashboard", encoding="utf-8")
        if os.name == "posix":
            os.chmod(target, 0o640)
        link = self.directory / "radar-link.html"
        self.make_link(link, target.relative_to(self.directory))
        self.cli("render", 0, "--out", str(link))
        self.assertTrue(link.is_symlink())
        self.assertEqual(link.resolve(), target.resolve())
        self.assertIn("EX-001", target.read_text(encoding="utf-8"))
        self.assertNotEqual(target.read_text(encoding="utf-8"), "old dashboard")
        if os.name == "posix":
            self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o640)

    def test_duplicate_source_extended(self):
        self.cards[0]["source_url"] = "https://twitter.com/Alice/status/12345?s=20&t=abc"
        self.cards[1]["source_url"] = "HTTPS://x.com/alice/status/12345/?fbclid=xyz#top"
        self.cards[2]["source_url"] = "https://x.com/alice/status/99999"
        self.path.write_text(json.dumps(self.cards), encoding="utf-8")
        result = self.cli("validate", 0)
        self.assertRegex(result, r"EX-002.*重复来源.*EX-001")
        self.assertEqual(result.count("重复来源"), 1)

    def test_invalid_calendar_dates_and_window_order(self):
        self.cards[0]["report_date"] = "2026-02-30"
        self.path.write_text(json.dumps(self.cards), encoding="utf-8")
        state_path = self.directory / "state.json"
        state = json.loads(state_path.read_text(encoding="utf-8"))
        state["window_start_cst"] = "2026-12-28 10:00"
        state["window_end_cst"] = "2026-12-27 10:00"
        state_path.write_text(json.dumps(state), encoding="utf-8")
        out = self.cli("validate", 0)
        self.assertIn("2026-02-30", out)
        self.assertIn("晚于 window_end_cst", out)

        state["window_start_cst"] = "2026-02-30 10:00"
        state_path.write_text(json.dumps(state), encoding="utf-8")
        self.assertIn("有效时间", self.cli("validate", 1))

    def test_feedback_inline_reasons_and_validation(self):
        state = self.directory / "state.json"
        self.cli("feedback", 0, "--text", "采用 EX-001：已有客户问过；Skip EX-002: Needs paid tools\n保留 EX-003（周末再看）")
        cards = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual([c["status"] for c in cards], ["采用", "跳过", "保留"])
        log = json.loads(state.read_text(encoding="utf-8"))["feedback_log"]
        self.assertEqual(
            [(x["card_id"], x["action"], x["reason"]) for x in log],
            [
                ("EX-001", "采用", "已有客户问过"),
                ("EX-002", "跳过", "Needs paid tools"),
                ("EX-003", "保留", "周末再看"),
            ],
        )
        # Replaying identical decision + reason is idempotent
        self.cli("feedback", 0, "--text", "采用 EX-001：已有客户问过")
        self.assertEqual(len(json.loads(state.read_text(encoding="utf-8"))["feedback_log"]), 3)
        # Reject missing action on --card and malformed extra text without delimiter
        self.cli("feedback", 1, "--card", "EX-001")
        self.cli("feedback", 1, "--text", "采用 EX-001 extra junk")
        self.cli("feedback", 1, "--text", "采用 EX-001:")

    def test_brief_and_review_insights_and_english(self):
        self.cli("feedback", 0, "--text", "采用 EX-001：匹配度高；跳过 EX-002：付费意愿未核实")
        zh_brief = self.cli("brief", 0)
        self.assertIn("共 3 张（优先提案 1 · 讨论候选 2）", zh_brief)
        self.assertIn("[采用]", zh_brief)
        self.assertIn("与你的匹配", zh_brief)
        en_brief = self.cli("brief", 0, "--lang", "en")
        self.assertIn("3 shortlisted (1 priority · 2 consider)", en_brief)
        self.assertIn("[Adopt]", en_brief)
        self.assertIn("- Fit:", en_brief)

        zh_review = self.cli("review", 0, "--days", "7")
        self.assertIn("评分校准：深入/采用均分 82.0 vs 跳过均分 68.0", zh_review)
        self.assertIn("待跟进机会", zh_review)
        self.assertIn("[采用] EX-001", zh_review)
        en_review = self.cli("review", 0, "--days", "7", "--lang", "en")
        self.assertIn("Score calibration: Explore/Adopt avg 82.0 vs Skip avg 68.0", en_review)
        self.assertIn("Active pipeline (1)", en_review)
        self.assertIn("[Adopt] EX-001", en_review)

    def test_readonly_preview_legacy_fit(self):
        self.cards[0][radar_cli.LEGACY_FIT_KEY] = self.cards[0].pop("fit_for_user")
        self.path.write_text(json.dumps(self.cards), encoding="utf-8")
        self.cli("render", 0)
        html = (self.directory / "radar.html").read_text(encoding="utf-8")
        preview = html.split('<div id="root">', 1)[1].split("</div>", 1)[0]
        self.assertIn("与你的匹配", preview)
        self.assertIn("前端", preview)

    def test_outcome_tracking_validation_and_roi_review(self):
        # Recording testing auto-promotes 未确认 -> 采用 and preserves partial fields on update
        self.cli("outcome", 0, "--card", "EX-001", "--stage", "testing", "--hours", "2", "--cost", "50", "--note", "联系 3 个团队")
        cards = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(cards[0]["status"], "采用")
        self.assertEqual(cards[0]["outcome"]["stage"], "验证中")
        self.assertEqual(cards[0]["outcome"]["cost"], 50.0)

        # Second update keeps cost=50 while advancing stage, hours, revenue
        self.cli("outcome", 0, "--card", "EX-001", "--stage", "won", "--hours", "4", "--revenue", "850", "--note", "首单成交")
        cards = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(cards[0]["outcome"]["stage"], "已成交")
        self.assertEqual(cards[0]["outcome"]["cost"], 50.0)
        self.assertEqual(cards[0]["outcome"]["revenue"], 850.0)
        self.cli("validate", 0)

        # Skip EX-002 to trigger score calibration & preference signal
        self.cli("feedback", 0, "--card", "EX-002", "--action", "跳过", "--reason", "未核实付费意愿")
        zh_review = self.cli("review", 0, "--days", "7")
        self.assertIn("实战投入与真实收益", zh_review)
        self.assertIn("实际收入 ¥850", zh_review)
        self.assertIn("净收益 ¥800", zh_review)
        self.assertIn("¥200/小时", zh_review)
        self.assertIn("偏好信号", zh_review)

        en_review = self.cli("review", 0, "--days", "7", "--lang", "en")
        self.assertIn("Real-world execution & ROI", en_review)
        self.assertIn("revenue ¥850", en_review)
        self.assertIn("Preference signal", en_review)

        # Validation rejects bad outcome fields
        self.cli("outcome", 1, "--card", "EX-001", "--stage", "won", "--hours", "-1")
        self.cli("outcome", 1, "--card", "NO-CARD", "--stage", "won")
        self.cli("outcome", 1, "--card", "EX-001", "--stage", "bogus")
        cards[0]["outcome"]["revenue"] = -10
        self.path.write_text(json.dumps(cards), encoding="utf-8")
        self.assertIn("outcome.revenue", self.cli("validate", 1))

    def test_policy_feeds_validation(self):
        pol_path = self.directory / "policy.json"
        pol = json.loads(pol_path.read_text(encoding="utf-8"))
        pol["feeds"] = ["https://example.org/rss.xml"]
        pol_path.write_text(json.dumps(pol), encoding="utf-8")
        self.cli("validate", 0)
        pol["feeds"] = ["file:///etc/passwd"]
        pol_path.write_text(json.dumps(pol), encoding="utf-8")
        self.assertIn("feeds[0]", self.cli("validate", 1))

    def test_fetch_dedup_partial_failure_and_isolation(self):
        from datetime import datetime, timezone

        now_ts = int(datetime.now(timezone.utc).timestamp())
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        old_iso = "2020-01-01T00:00:00Z"

        # Add one seen_id and one custom feed in workspace
        state_p = self.directory / "state.json"
        st = json.loads(state_p.read_text(encoding="utf-8"))
        st["seen_ids"].append("hn:100")
        state_p.write_text(json.dumps(st), encoding="utf-8")
        pol_p = self.directory / "policy.json"
        pol = json.loads(pol_p.read_text(encoding="utf-8"))
        pol["feeds"] = ["https://blog.example.org/feed.xml"]
        pol_p.write_text(json.dumps(pol), encoding="utf-8")
        cards_before = self.path.read_bytes()
        state_before = state_p.read_bytes()

        hn_json = json.dumps({
            "hits": [
                {"objectID": "100", "title": "Already Seen", "url": "https://seen.example.org/1", "author": "a", "points": 50, "num_comments": 10, "created_at_i": now_ts},
                {"objectID": "101", "title": "Already In Cards", "url": "https://llmstxt.org/?utm_source=hn", "author": "b", "points": 30, "num_comments": 5, "created_at_i": now_ts},
                {"objectID": "102", "title": "Show HN: Paid Micro Tool", "url": "https://micro.example.org/tool", "author": "alice", "points": 88, "num_comments": 24, "created_at_i": now_ts, "story_text": "<p>First $500 MRR</p>"},
            ]
        }).encode("utf-8")

        gh_json = json.dumps({
            "items": [
                {"id": 9001, "full_name": "org/dup-tool", "html_url": "https://micro.example.org/tool/", "owner": {"login": "org"}, "stargazers_count": 120, "forks_count": 10, "language": "Python", "created_at": now_iso, "description": "Duplicate URL across source"},
                {"id": 9002, "full_name": "org/new-agent-kit", "html_url": "https://github.com/org/new-agent-kit", "owner": {"login": "org"}, "stargazers_count": 210, "forks_count": 19, "language": "TypeScript", "created_at": now_iso, "description": "Zero-dep agent toolkit"},
            ]
        }).encode("utf-8")

        rss_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item><guid>r1</guid><title>Fresh RSS Signal</title><link>https://blog.example.org/post-1</link><pubDate>{now_iso}</pubDate><description>Actionable niche</description></item>
          <item><guid>r2</guid><title>Ancient Post</title><link>https://blog.example.org/old</link><pubDate>{old_iso}</pubDate><description>Too old</description></item>
        </channel></rss>""".encode("utf-8")

        def fake_fetch(url, timeout=15, extra_headers=None):
            if "hn.algolia.com" in url:
                return hn_json
            if "api.github.com" in url:
                return gh_json
            if "producthunt.com" in url:
                raise OSError("temporary timeout")
            if "blog.example.org" in url:
                return rss_xml
            raise AssertionError(f"Unexpected URL: {url}")

        with patch("radar_cli.fetch_url", side_effect=fake_fetch):
            out = self.cli("fetch", 0, "--sources", "hn,github,ph,rss", "--hours", "72")
        self.assertIn("Show HN: Paid Micro Tool", out)
        self.assertIn("org/new-agent-kit", out)
        self.assertIn("Fresh RSS Signal", out)
        self.assertNotIn("Already Seen", out)
        self.assertNotIn("Already In Cards", out)
        self.assertNotIn("Ancient Post", out)
        self.assertIn("ph: temporary timeout", self.stderr.getvalue())

        cand_path = self.directory / "candidates.json"
        self.assertTrue(cand_path.is_file())
        saved = json.loads(cand_path.read_text(encoding="utf-8"))
        self.assertEqual([c["source_id"] for c in saved["candidates"]], ["hn:102", "gh:9002", "rss:blog.example.org:r1"])
        self.assertEqual(saved["skipped_seen"], 3)
        # Must NOT touch cards.json or state.json!
        self.assertEqual(self.path.read_bytes(), cards_before)
        self.assertEqual(state_p.read_bytes(), state_before)

        # Reject unsafe feed scheme
        self.cli("fetch", 1, "--sources", "rss", "--feed", "file:///etc/hosts")
