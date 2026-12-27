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
        self.assertEqual(strict.count("[错误]"), 2)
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
