#!/usr/bin/env python3
"""info-gap-radar CLI: init / fetch / validate / render / demo / brief / feedback / outcome / review.

Zero third-party dependencies: Python 3.8+ standard library only.

  python3 radar_cli.py init     [--dir ./workspace] [--blank] [--force]
  python3 radar_cli.py fetch    [--dir ./workspace] [--sources hn,github,ph,rss] [--hours 72]
  python3 radar_cli.py validate [--dir ./workspace] [--strict]
  python3 radar_cli.py render   [--dir ./workspace] [--out radar.html] [--skip-validate] [--strict]
  python3 radar_cli.py outcome  --card IG-001 --stage 已成交 [--hours 4] [--cost 0] [--revenue 800]
  python3 radar_cli.py demo     [--out radar-demo.html]
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import shutil
import stat
import sys
import tempfile
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from html import escape, unescape
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse

KIT = Path(__file__).resolve().parent
EXAMPLES = KIT / "examples"
TEMPLATE = KIT / "template.html"
MARKER = "/*__RADAR_DATA_JSON__*/null"

FILES = {
    "policy.json": "policy.example.json",
    "cards.json": "cards.example.json",
    "graph.json": "graph.example.json",
    "state.json": "state.example.json",
}

NODE_TYPES = ("capability", "note", "opportunity", "channel", "constraint")
TIERS = ("优先提案", "讨论候选", "不建卡")
VERIFICATION = ("已核实", "部分未核实", "未核实")
STATUSES = ("未确认", "深入", "采用", "保留", "跳过")
FEEDBACK_ACTIONS = ("深入", "采用", "保留", "跳过")
OUTCOME_STAGES = ("验证中", "已成交", "暂停", "已放弃")
OUTCOME_ALIASES = {
    "testing": "验证中",
    "validating": "验证中",
    "in_progress": "验证中",
    "won": "已成交",
    "closed": "已成交",
    "paid": "已成交",
    "paused": "暂停",
    "hold": "暂停",
    "dropped": "已放弃",
    "abandoned": "已放弃",
    "failed": "已放弃",
}
FETCH_SOURCES = ("hn", "github", "ph", "rss")
MAX_FETCH_BYTES = 2 * 1024 * 1024
USER_AGENT = "info-gap-radar/2.0 (+https://github.com/Mingo-318/info-gap-radar)"
TAG_RE = re.compile(r"<[^>]+>")
CST_TZ = timezone(timedelta(hours=8))

CARD_REQUIRED_TEXT = (
    "id", "title", "tier", "score_reason", "opportunity", "info_gap", "first_step",
    "risks_and_cost", "source_author", "source_time_cst", "source_url",
    "verification_status", "verification_note", "report_date",
)
DEFAULT_DIMENSIONS = {
    "变现路径清晰度": 30,
    "与现有能力匹配度": 20,
    "信息差新鲜度与窗口期": 20,
    "启动与验证难度（兼职友好）": 15,
    "合规与持续性": 15,
}
DIFFICULTY_DIM = "启动与验证难度（兼职友好）"

# Legacy field name kept readable for backward compatibility, assembled at runtime
# so this file itself stays free of personal identifiers.
LEGACY_FIT_KEY = "fit_for_" + "".join(chr(c) for c in (119, 117, 95, 109, 101, 110, 103))

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CST_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$")
TRACKING_PARAMS = {"fbclid", "gclid", "mc_cid", "mc_eid", "ref_src", "ref_url", "spm"}
X_HOSTS = {"x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"}
ACTION_ALIASES = dict(zip(("explore", "adopt", "save", "skip"), FEEDBACK_ACTIONS))
REASON_SPLIT_RE = re.compile(r"^(\S+?)(?:\s*(?:[:：,，—–]|-\s+)\s*(.+)|\s*[（(]\s*(.+?)\s*[)）])?$")
EN_LABELS = {
    "优先提案": "Priority",
    "讨论候选": "Consider",
    "不建卡": "Discard",
    "已核实": "Verified",
    "部分未核实": "Partial",
    "未核实": "Unverified",
    "未确认": "Pending",
    "深入": "Explore",
    "采用": "Adopt",
    "保留": "Save",
    "跳过": "Skip",
    "验证中": "Testing",
    "已成交": "Won",
    "暂停": "Paused",
    "已放弃": "Dropped",
    "变现路径清晰度": "Revenue path",
    "与现有能力匹配度": "Fit with your skills",
    "信息差新鲜度与窗口期": "Timing and novelty",
    "启动与验证难度（兼职友好）": "Ease of testing",
    "合规与持续性": "Compliance and durability",
}


def fmt_money(amount: float, currency: str = "CNY") -> str:
    cur = (currency or "CNY").upper()
    sign = "-" if amount < 0 else ""
    val = abs(amount)
    num = f"{val:,.0f}" if abs(val - round(val)) < 1e-6 else f"{val:,.2f}"
    if cur == "CNY":
        return f"{sign}¥{num}"
    if cur == "USD":
        return f"{sign}${num}"
    return f"{sign}{cur} {num}"


def is_valid_iso_date(v: str) -> bool:
    if not DATE_RE.match(v):
        return False
    try:
        return date.fromisoformat(v).isoformat() == v
    except ValueError:
        return False


def parse_cst_time(v: str) -> datetime | None:
    if not CST_RE.match(v):
        return None
    try:
        return datetime.strptime(v, "%Y-%m-%d %H:%M")
    except ValueError:
        return None


def canonical_source_key(raw_url: str) -> tuple:
    url = urlparse(raw_url)
    scheme = url.scheme.lower()
    host = url.netloc.lower()
    if host in X_HOSTS:
        host = "x.com"
    path = (url.path or "/").rstrip("/") or "/"
    is_x_status = host == "x.com" and "/status/" in path.lower()
    if is_x_status:
        path = path.lower()
    params = tuple(sorted(
        (k, v)
        for k, v in parse_qsl(url.query, keep_blank_values=True)
        if not k.lower().startswith("utm_")
        and k.lower() not in TRACKING_PARAMS
        and not (is_x_status and k.lower() in ("s", "t"))
    ))
    return (scheme, host, path, url.params, params)


def parse_feedback_item(item: str) -> tuple[str, str, str] | None:
    parts = item.strip().split(None, 1)
    if len(parts) != 2:
        return None
    raw_action, rest = parts[0], parts[1].strip()
    action = ACTION_ALIASES.get(raw_action.lower(), raw_action)
    if action not in FEEDBACK_ACTIONS or not rest:
        return None
    m = REASON_SPLIT_RE.match(rest)
    if not m:
        return None
    cid = m.group(1)
    reason = (m.group(2) or m.group(3) or "").strip()
    return action, cid, reason


class Report:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []

    def err(self, where: str, msg: str) -> None:
        self.errors.append(f"{where}: {msg}")

    def warn(self, where: str, msg: str) -> None:
        self.warnings.append(f"{where}: {msg}")


def load_json(path: Path, rep: Report):
    if not path.exists():
        rep.err(path.name, f"文件不存在（{path}）。可先运行 python3 radar_cli.py init")
        return None
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        rep.err(path.name, f"无法读取：{exc}")
        return None
    try:
        value = json.loads(text)
        if value is None:
            rep.err(path.name, "文件内容不能为 null")
        return value
    except json.JSONDecodeError as exc:
        rep.err(path.name, f"JSON 语法错误：第 {exc.lineno} 行第 {exc.colno} 列，{exc.msg}")
        return None


def is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def is_text(v) -> bool:
    return isinstance(v, str) and v.strip() != ""


def check_url(v) -> str | None:
    if not isinstance(v, str) or not v.strip():
        return "必须是非空字符串"
    if v != v.strip() or any(ch.isspace() for ch in v):
        return "链接中不能包含空白字符"
    try:
        p = urlparse(v)
    except ValueError as exc:
        return f"无法解析（{exc}）"
    if p.scheme not in ("http", "https"):
        return "必须以 http:// 或 https:// 开头"
    if not p.netloc or "." not in p.netloc.split("@")[-1].split(":")[0] and p.hostname not in ("localhost",):
        return "缺少有效域名"
    return None


def fit_text(card: dict):
    if "fit_for_user" in card:
        return card.get("fit_for_user"), "fit_for_user"
    if LEGACY_FIT_KEY in card:
        return card.get(LEGACY_FIT_KEY), LEGACY_FIT_KEY
    return None, "fit_for_user"


# ---------------------------------------------------------------- policy

def validate_policy(policy, rep: Report) -> dict:
    """Returns dimension name -> max."""
    dims = dict(DEFAULT_DIMENSIONS)
    if policy is None:
        return dims
    if not isinstance(policy, dict):
        rep.err("policy.json", "顶层必须是 JSON 对象")
        return dims
    if not is_text(policy.get("goal")):
        rep.err("policy.json", "缺少必填字段 goal（非空字符串）")
    rl = policy.get("red_lines")
    if not isinstance(rl, list) or not rl:
        rep.err("policy.json", "缺少必填字段 red_lines（非空数组）")
    elif not all(is_text(x) for x in rl):
        rep.err("policy.json", "red_lines 中每一项都必须是非空字符串")
    rubric = policy.get("rubric")
    if not isinstance(rubric, dict):
        rep.err("policy.json", "缺少必填字段 rubric（对象）")
    else:
        d = rubric.get("dimensions")
        if not isinstance(d, list) or not d:
            rep.err("policy.json", "rubric.dimensions 必须是非空数组")
        else:
            new: dict = {}
            for i, item in enumerate(d):
                where = f"policy.json rubric.dimensions[{i}]"
                if not isinstance(item, dict) or not is_text(item.get("name")) or not is_number(item.get("max")):
                    rep.err(where, "每项必须包含 name（字符串）和 max（数字）")
                    continue
                if item["name"] in new:
                    rep.err(where, f"维度名称重复：{item['name']}")
                if item["max"] <= 0:
                    rep.err(where, f"max 必须大于 0，当前为 {item['max']}")
                new[item["name"]] = item["max"]
            if new:
                dims = new
                total = rubric.get("total", 100)
                if is_number(total) and abs(sum(new.values()) - total) > 1e-9:
                    rep.err("policy.json", f"rubric.dimensions 各项 max 之和为 {sum(new.values())}，与 total={total} 不一致")
        tiers = rubric.get("tiers")
        if tiers is not None and not isinstance(tiers, dict):
            rep.err("policy.json", "rubric.tiers 必须是对象")
    dl = policy.get("daily_limit")
    if dl is not None and (not isinstance(dl, int) or isinstance(dl, bool) or dl <= 0):
        rep.err("policy.json", "daily_limit 必须是正整数")
    sq = policy.get("search_queries")
    if sq is not None and not isinstance(sq, list):
        rep.err("policy.json", "search_queries 必须是数组")
    feeds = policy.get("feeds")
    if feeds is not None:
        if not isinstance(feeds, list):
            rep.err("policy.json", "feeds 必须是 URL 字符串数组")
        else:
            for i, u in enumerate(feeds):
                problem = check_url(u)
                if problem:
                    rep.err(f"policy.json feeds[{i}]", f"URL 格式错误（{u!r}）：{problem}")
    return dims


# ---------------------------------------------------------------- cards

def expected_tier(score: float) -> str:
    if score >= 80:
        return "优先提案"
    if score >= 60:
        return "讨论候选"
    return "不建卡"


def validate_cards(cards_raw, dims: dict, policy, rep: Report) -> set:
    ids: set = set()
    if cards_raw is None:
        return ids
    cards = cards_raw.get("cards") if isinstance(cards_raw, dict) else cards_raw
    if not isinstance(cards, list):
        rep.err("cards.json", "顶层必须是卡片数组，或包含 cards 数组的对象")
        return ids
    daily_limit = policy.get("daily_limit") if isinstance(policy, dict) else None
    sources = {}
    for i, c in enumerate(cards):
        label = f"cards.json[{i}]"
        if not isinstance(c, dict):
            rep.err(label, "每张卡片必须是对象")
            continue
        cid = c.get("id")
        if is_text(cid):
            label = f"cards.json {cid}"
            if cid in ids:
                rep.err(label, f"卡片 id 重复：{cid}")
            ids.add(cid)
        else:
            rep.err(label, "缺少必填字段 id（非空字符串）")

        for f in ("key_claims_verified", "needs_paid_tools", "has_actionable_steps", "red_line_hit"):
            if f in c and not isinstance(c[f], bool):
                rep.err(label, f"{f} 必须是布尔值 true 或 false")
        for f in CARD_REQUIRED_TEXT:
            if f == "id":
                continue
            if not is_text(c.get(f)):
                rep.err(label, f"缺少必填字段 {f}（非空字符串）")
        fit, fit_name = fit_text(c)
        if not is_text(fit):
            rep.err(label, "缺少必填字段 fit_for_user（非空字符串）")
        elif fit_name != "fit_for_user":
            rep.warn(label, "使用了旧字段名保存“适配度说明”，建议改名为 fit_for_user")

        if "source_url" in c and is_text(c.get("source_url")):
            problem = check_url(c["source_url"])
            if problem:
                rep.err(label, f"source_url 格式错误（{c['source_url']}）：{problem}")
            else:
                key = canonical_source_key(c["source_url"])
                if key in sources:
                    rep.warn(label, f"疑似重复来源，已用于 {sources[key]}。请核对是否有新的事实")
                else:
                    sources[key] = cid if is_text(cid) else label
        ss = c.get("supporting_sources")
        if ss is not None:
            if not isinstance(ss, list):
                rep.err(label, "supporting_sources 必须是数组")
            else:
                for j, s in enumerate(ss):
                    if not isinstance(s, dict) or not is_text(s.get("label")):
                        rep.err(label, f"supporting_sources[{j}] 必须包含 label（非空字符串）和 url")
                        continue
                    problem = check_url(s.get("url"))
                    if problem:
                        rep.err(label, f"supporting_sources[{j}].url 格式错误（{s.get('url')}）：{problem}")

        if is_text(c.get("report_date")) and not is_valid_iso_date(c["report_date"]):
            rep.warn(label, f"report_date 建议使用有效日期 YYYY-MM-DD，当前为 {c['report_date']}")
        st = c.get("status")
        if st is not None and st not in STATUSES:
            rep.warn(label, f"status 建议为 {' / '.join(STATUSES)} 之一，当前为 {st}")

        # score
        score = c.get("score")
        if not is_number(score):
            rep.err(label, "score 必须是数字")
            score = None
        elif not (0 <= score <= 100):
            rep.err(label, f"score 必须在 0–100 之间，当前为 {score}")

        bd = c.get("score_breakdown")
        if not isinstance(bd, dict) or not bd:
            rep.err(label, "缺少必填字段 score_breakdown（对象）")
        else:
            ok = True
            for k, v in bd.items():
                if not is_number(v):
                    rep.err(label, f"score_breakdown[{k}] 必须是数字")
                    ok = False
                elif v < 0:
                    rep.err(label, f"score_breakdown[{k}] 不能为负数，当前为 {v}")
                if k not in dims:
                    rep.err(label, f"score_breakdown 含未知维度“{k}”，应为：{'、'.join(dims)}")
                elif is_number(v) and v > dims[k]:
                    rep.err(label, f"score_breakdown[{k}]={v} 超过该维度上限 {dims[k]}")
            for k in dims:
                if k not in bd:
                    rep.err(label, f"score_breakdown 缺少维度“{k}”")
            if ok and score is not None:
                total = sum(v for v in bd.values() if is_number(v))
                if abs(total - score) > 1e-9:
                    rep.err(label, f"score={score} 与 score_breakdown 各项之和 {total} 不一致")
            if c.get("needs_paid_tools") is True and is_number(bd.get(DIFFICULTY_DIM)) and bd[DIFFICULTY_DIM] > 5:
                rep.err(label, f"needs_paid_tools=true 时，{DIFFICULTY_DIM} 应封顶 5，当前为 {bd[DIFFICULTY_DIM]}")

        tier = c.get("tier")
        if is_text(tier) and tier not in TIERS:
            rep.err(label, f"tier 必须是 {' / '.join(TIERS)} 之一，当前为 {tier}")
        if score is not None and is_text(tier):
            exp = expected_tier(score)
            if exp == "不建卡":
                rep.err(label, f"score={score} ≤ 59，按规则不建卡，应从 cards.json 移除")
            elif tier != exp:
                rep.err(label, f"score={score} 应对应 tier“{exp}”，当前为“{tier}”（80–100 优先提案 / 60–79 讨论候选 / ≤59 不建卡）")

        vs = c.get("verification_status")
        if is_text(vs):
            if vs not in VERIFICATION:
                rep.warn(label, f"verification_status 建议为 {' / '.join(VERIFICATION)} 之一，当前为 {vs}")
            claims = c.get("key_claims_verified")
            if score is not None and (vs != "已核实" or claims is False):
                reason = "key_claims_verified=false" if claims is False else f"verification_status 为“{vs}”"
                if score > 69:
                    if vs in ("部分未核实", "未核实") and claims is True:
                        rep.warn(label, f"verification_status 为“{vs}”但 key_claims_verified=true，score={score}；请确认关键说法确实已核实，否则应封顶 69")
                    else:
                        rep.err(label, f"{reason}，score={score} 超过未核实封顶 69；请核对核实状态和关键说法，或将总分降至 69 及以下")
                elif score > 59 and vs in VERIFICATION:
                    rep.warn(label, f"{reason}：请确认关键说法是否未核实；若未核实，总分应封顶 69")
        if c.get("has_actionable_steps") is False and score is not None and score > 59:
            rep.err(label, f"has_actionable_steps=false（没有具体可执行步骤），总分应封顶 59 且不建卡，当前 score={score}")
        if c.get("red_line_hit") is True:
            rep.err(label, "red_line_hit=true：触碰合规红线的机会应直接剔除")
        outcome = c.get("outcome")
        if outcome is not None:
            if not isinstance(outcome, dict):
                rep.err(label, "outcome 必须是对象")
            else:
                stage = outcome.get("stage")
                if stage not in OUTCOME_STAGES:
                    rep.err(label, f"outcome.stage 必须是 {' / '.join(OUTCOME_STAGES)} 之一，当前为 {stage!r}")
                for num_field in ("hours", "cost", "revenue"):
                    if num_field in outcome and outcome[num_field] is not None:
                        val = outcome[num_field]
                        if not is_number(val) or val < 0:
                            rep.err(label, f"outcome.{num_field} 必须是非负数字，当前为 {val!r}")
                if "currency" in outcome and outcome["currency"] is not None and not is_text(outcome["currency"]):
                    rep.err(label, "outcome.currency 必须是非空字符串")
                if "note" in outcome and outcome["note"] is not None and not isinstance(outcome["note"], str):
                    rep.err(label, "outcome.note 必须是字符串")
                upd = outcome.get("updated_at")
                if is_text(upd) and not is_valid_iso_date(upd):
                    rep.warn(label, f"outcome.updated_at 建议使用有效日期 YYYY-MM-DD，当前为 {upd}")

    if isinstance(daily_limit, int) and not isinstance(daily_limit, bool):
        by_date: dict = {}
        for c in cards:
            if isinstance(c, dict) and is_text(c.get("report_date")):
                by_date[c["report_date"]] = by_date.get(c["report_date"], 0) + 1
        for d, n in sorted(by_date.items()):
            if n > daily_limit:
                rep.warn("cards.json", f"{d} 有 {n} 张卡，超过 policy.daily_limit={daily_limit}")
    return ids


# ---------------------------------------------------------------- graph

def validate_graph(graph, card_ids: set, rep: Report) -> tuple[int, int]:
    if graph is None:
        return 0, 0
    if not isinstance(graph, dict):
        rep.err("graph.json", "顶层必须是 JSON 对象")
        return 0, 0
    nodes = graph.get("nodes")
    edges = graph.get("edges")
    if not isinstance(nodes, list):
        rep.err("graph.json", "缺少必填字段 nodes（数组）")
        nodes = []
    if not isinstance(edges, list):
        rep.err("graph.json", "缺少必填字段 edges（数组）")
        edges = []
    node_ids: set = set()
    for i, n in enumerate(nodes):
        label = f"graph.json nodes[{i}]"
        if not isinstance(n, dict):
            rep.err(label, "节点必须是对象")
            continue
        nid = n.get("id")
        if is_text(nid):
            label = f"graph.json 节点 {nid}"
            if nid in node_ids:
                rep.err(label, f"节点 id 重复：{nid}")
            node_ids.add(nid)
        else:
            rep.err(label, "缺少必填字段 id（非空字符串）")
        if not is_text(n.get("label")):
            rep.err(label, "缺少必填字段 label（非空字符串）")
        t = n.get("type")
        if t not in NODE_TYPES:
            rep.err(label, f"type 必须是 {' / '.join(NODE_TYPES)} 之一，当前为 {t!r}")
        if "url" in n and n.get("url") not in (None, ""):
            problem = check_url(n.get("url"))
            if problem:
                rep.err(label, f"url 格式错误（{n.get('url')}）：{problem}")
        if t == "opportunity":
            cid = n.get("cardId")
            if not is_text(cid):
                rep.err(label, "opportunity 节点缺少 cardId")
            elif cid not in card_ids:
                rep.err(label, f"cardId={cid} 在 cards.json 中不存在")
        elif "cardId" in n and is_text(n.get("cardId")) and n["cardId"] not in card_ids:
            rep.warn(label, f"cardId={n['cardId']} 在 cards.json 中不存在")
        pts = n.get("points")
        if pts is not None and (not isinstance(pts, list) or not all(isinstance(p, str) for p in pts)):
            rep.err(label, "points 必须是字符串数组")
    seen_edges: set = set()
    for i, e in enumerate(edges):
        label = f"graph.json edges[{i}]"
        if not isinstance(e, dict):
            rep.err(label, "边必须是对象")
            continue
        s, t = e.get("source"), e.get("target")
        label = f"graph.json edges[{i}] ({s} -> {t})"
        if not is_text(s):
            rep.err(label, "缺少 source")
        elif s not in node_ids:
            rep.err(label, f"悬空边：source={s} 不存在于 nodes")
        if not is_text(t):
            rep.err(label, "缺少 target")
        elif t not in node_ids:
            rep.err(label, f"悬空边：target={t} 不存在于 nodes")
        if is_text(s) and s == t:
            rep.warn(label, "边的 source 与 target 相同（自环）")
        if not is_text(e.get("relation")):
            rep.err(label, "缺少必填字段 relation（非空字符串）")
        st = e.get("strength")
        if st is not None and (not is_number(st) or not (1 <= st <= 3)):
            rep.warn(label, f"strength 建议为 1–3 的数字，当前为 {st}")
        key = (s, t, e.get("relation"))
        if key in seen_edges:
            rep.warn(label, "重复的边")
        seen_edges.add(key)
    linked = {n.get("cardId") for n in nodes if isinstance(n, dict) and n.get("type") == "opportunity"}
    for cid in sorted(card_ids - linked):
        rep.warn("graph.json", f"卡片 {cid} 没有对应的 opportunity 节点")
    return len(nodes), len(edges)


# ---------------------------------------------------------------- state

def validate_state(state, card_ids: set, rep: Report) -> None:
    if state is None:
        return
    if not isinstance(state, dict):
        rep.err("state.json", "顶层必须是 JSON 对象")
        return
    parsed_win: dict[str, datetime] = {}
    for f in ("window_start_cst", "window_end_cst"):
        v = state.get(f)
        if v is None:
            rep.warn("state.json", f"缺少 {f}（扫描窗口，格式 YYYY-MM-DD HH:MM）")
        elif not isinstance(v, str):
            rep.err("state.json", f"{f} 必须是字符串，格式 YYYY-MM-DD HH:MM，当前为 {v!r}")
        elif v:
            dt = parse_cst_time(v)
            if dt is None:
                rep.err("state.json", f"{f} 必须是有效时间，格式 YYYY-MM-DD HH:MM，当前为 {v!r}")
            else:
                parsed_win[f] = dt
    if "window_start_cst" in parsed_win and "window_end_cst" in parsed_win:
        if parsed_win["window_start_cst"] > parsed_win["window_end_cst"]:
            rep.warn("state.json", f"window_start_cst（{state['window_start_cst']}）晚于 window_end_cst（{state['window_end_cst']}）")
    if "seen_ids" not in state and "seen_post_ids" not in state:
        rep.warn("state.json", "缺少 seen_ids（已见来源 ID 列表，用于增量去重）")
    for f in ("seen_ids", "seen_post_ids"):
        if f in state and (not isinstance(state[f], list) or not all(isinstance(x, (str, int)) and not isinstance(x, bool) for x in state[f])):
            rep.err("state.json", f"{f} 必须是字符串或数字组成的数组")
    runs = state.get("runs")
    if runs is None:
        rep.warn("state.json", "缺少 runs（每次运行的统计数组）")
    elif not isinstance(runs, list):
        rep.err("state.json", "runs 必须是数组")
    else:
        for i, r in enumerate(runs):
            if not isinstance(r, dict):
                rep.err(f"state.json runs[{i}]", "必须是对象")
            elif not is_text(r.get("report_date")):
                rep.err(f"state.json runs[{i}]", "缺少 report_date")
            elif not is_valid_iso_date(r["report_date"]):
                rep.warn(f"state.json runs[{i}]", f"report_date 建议使用有效日期 YYYY-MM-DD，当前为 {r['report_date']}")
    fb = state.get("feedback_log")
    if fb is None:
        rep.warn("state.json", "缺少 feedback_log（用户反馈记录数组，可为空数组）")
    elif not isinstance(fb, list):
        rep.err("state.json", "feedback_log 必须是数组")
    else:
        for i, f in enumerate(fb):
            where = f"state.json feedback_log[{i}]"
            if not isinstance(f, dict):
                rep.err(where, "必须是对象")
                continue
            if f.get("action") not in FEEDBACK_ACTIONS:
                rep.err(where, f"action 必须是 {' / '.join(FEEDBACK_ACTIONS)} 之一，当前为 {f.get('action')!r}")
            cid = f.get("card_id")
            if not is_text(cid):
                rep.err(where, "缺少 card_id")
            elif cid not in card_ids:
                rep.warn(where, f"card_id={cid} 在 cards.json 中不存在")


# ---------------------------------------------------------------- commands

def validate_dir(d: Path, strict: bool = False) -> tuple[Report, dict]:
    rep = Report()
    policy = load_json(d / "policy.json", rep)
    cards = load_json(d / "cards.json", rep)
    graph = load_json(d / "graph.json", rep)
    state = load_json(d / "state.json", rep)
    if any(isinstance(x, dict) and x.get("example") is True for x in (policy, graph, state)):
        rep.warn("工作区", "含示例数据，正式扫描请在新目录运行 init --blank")
    dims = validate_policy(policy, rep)
    ids = validate_cards(cards, dims, policy, rep)
    nn, ne = validate_graph(graph, ids, rep)
    validate_state(state, ids, rep)
    card_list = cards.get("cards") if isinstance(cards, dict) else cards
    card_list = card_list if isinstance(card_list, list) else []
    summary = {
        "cards": len(card_list),
        "priority": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "优先提案"),
        "discussion": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "讨论候选"),
        "nodes": nn,
        "edges": ne,
        "cards_raw": cards,
        "cards_data": card_list,
        "policy": policy,
        "graph": graph,
        "state": state,
    }
    if strict and rep.warnings:
        rep.errors.extend("（strict）" + w for w in rep.warnings)
        rep.warnings = []
    return rep, summary


def print_report(rep: Report, d: Path) -> None:
    for w in rep.warnings:
        print(f"  [警告] {w}")
    for e in rep.errors:
        print(f"  [错误] {e}")
    if rep.errors:
        print(f"校验失败：{d} 共 {len(rep.errors)} 个错误、{len(rep.warnings)} 个警告。")
    else:
        print(f"校验通过：{d} 共 0 个错误、{len(rep.warnings)} 个警告。")


def cmd_init(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    missing = [src for src in FILES.values() if not (EXAMPLES / src).exists()]
    if missing:
        print(f"examples/ 缺少文件：{', '.join(missing)}", file=sys.stderr)
        return 1
    d.mkdir(parents=True, exist_ok=True)
    if args.blank:
        policy = json.loads((EXAMPLES / FILES["policy.json"]).read_text(encoding="utf-8"))
        policy.pop("example", None)
        policy.pop("updated", None)
        policy["profile"] = {}
        blank = {"policy.json": policy, "cards.json": [], "graph.json": {"nodes": [], "edges": []},
                 "state.json": {"window_start_cst": "", "window_end_cst": "", "seen_ids": [],
                                "runs": [], "feedback_log": []}}
    written, skipped = [], []
    for dst, src in FILES.items():
        target = d / dst
        if target.exists() and not args.force:
            skipped.append(dst)
            continue
        if args.blank:
            target.write_text(json.dumps(blank[dst], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        else:
            shutil.copyfile(EXAMPLES / src, target)
        written.append(dst)
    print(f"工作区：{d}")
    if written:
        print("  已写入：" + "、".join(written) + ("（空白工作区，请先填写个人画像）" if args.blank else "（示例数据，仅供试用）"))
    if skipped:
        print("  已存在，未覆盖：" + "、".join(skipped) + "（如需重置，加 --force）")
    print(f"下一步：python3 radar_cli.py validate --dir {args.dir}")
    return 0


def today_cst():
    return datetime.now(timezone(timedelta(hours=8))).date()


def cmd_report(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    rep, s = validate_dir(d)
    if rep.errors:
        print_report(rep, d)
        return 1
    for warning in rep.warnings:
        print(f"  [警告] {warning}", file=sys.stderr)
    state, cards = s["state"], s["cards_data"]
    en = getattr(args, "lang", "zh") == "en"
    lbl = (lambda v: EN_LABELS.get(v, v)) if en else (lambda v: v)
    if any(x.get("example") for x in (state, s["policy"], s["graph"])):
        print("**Example data, for preview only**" if en else "**示例数据，仅供试用**")
    if args.command == "brief":
        runs = state.get("runs") or []
        latest = runs[-1]["report_date"] if runs else max((c["report_date"] for c in cards), default="")
        if args.date is not None:
            if not is_valid_iso_date(args.date):
                print("请填写有效日期 YYYY-MM-DD", file=sys.stderr)
                return 1
        day = args.date or latest
        selected = [c for c in cards if c["report_date"] == day]
        if en:
            print(f"## Info Gap Radar · {day or 'No scan yet'}")
        else:
            print(f"## 信息差雷达 · {day or '尚未扫描'}")
        if not selected:
            print("No new cards for this date." if en else "本期无新增")
            return 0
        pri = sum(1 for c in selected if c.get("tier") == "优先提案")
        disc = sum(1 for c in selected if c.get("tier") == "讨论候选")
        if en:
            print(f"{len(selected)} shortlisted ({pri} priority · {disc} consider)")
        else:
            print(f"共 {len(selected)} 张（优先提案 {pri} · 讨论候选 {disc}）")
        for c in sorted(selected, key=lambda item: -item["score"]):
            st = c.get("status")
            st_tag = f" · [{lbl(st)}]" if st and st != "未确认" else ""
            fit, _ = fit_text(c)
            if en:
                print(f'\n### {c["id"]} · {c["title"]} ({c["score"]} pts · {lbl(c["tier"])}){st_tag}')
                print(f'- {lbl(c["verification_status"])} · {c["source_url"]}')
                print(f'- Info gap: {c["info_gap"]}')
                if is_text(fit):
                    print(f'- Fit: {fit}')
                print(f'- First step: {c["first_step"]}')
                print(f'- Risks: {c["risks_and_cost"]}')
            else:
                print(f'\n### {c["id"]} · {c["title"]}（{c["score"]} 分 · {c["tier"]}）{st_tag}')
                print(f'- {c["verification_status"]} · {c["source_url"]}')
                print(f'- 信息差：{c["info_gap"]}')
                if is_text(fit):
                    print(f'- 与你的匹配：{fit}')
                print(f'- 第一步：{c["first_step"]}')
                print(f'- 风险：{c["risks_and_cost"]}')
        return 0

    end = today_cst()
    if not 1 <= args.days <= end.toordinal():
        print("请指定有效的复盘天数", file=sys.stderr)
        return 1
    start = end - timedelta(days=args.days - 1)
    recent = []
    for entry in state.get("feedback_log") or []:
        try:
            day = date.fromisoformat(str(entry.get("date", ""))[:10])
        except ValueError:
            print("已忽略缺少有效日期的反馈", file=sys.stderr)
            continue
        if start <= day <= end:
            recent.append(entry)
    if en:
        print(f"## Feedback Review · {start} to {end} (UTC+8)")
    else:
        print(f"## 反馈复盘 · {start} 至 {end}（北京时间）")
    card_map = {c["id"]: c for c in cards}
    active = sorted(
        (c for c in cards if c.get("status") in ("采用", "深入")),
        key=lambda item: (0 if item.get("status") == "采用" else 1, -item["score"], item["id"]),
    )
    if not recent:
        print("No feedback in this period." if en else "暂无反馈")
    else:
        counts = Counter(f["action"] for f in recent)
        uniq = len(set(f["card_id"] for f in recent))
        if en:
            print(f"{len(recent)} decisions across {uniq} cards")
        else:
            print(f"共 {len(recent)} 次反馈，涉及 {uniq} 张卡片")
        for action in FEEDBACK_ACTIONS:
            n = counts[action]
            if en:
                print(f"- {lbl(action)}: {n} ({n / len(recent):.1%})")
            else:
                print(f"- {action} {n} 次（{n / len(recent):.1%}）")
        pos_cards = [card_map[f["card_id"]] for f in recent if f["action"] in ("深入", "采用") and f["card_id"] in card_map]
        skip_cards = [card_map[f["card_id"]] for f in recent if f["action"] == "跳过" and f["card_id"] in card_map]
        if pos_cards and skip_cards:
            pos_avg = sum(c["score"] for c in pos_cards) / len(pos_cards)
            skip_avg = sum(c["score"] for c in skip_cards) / len(skip_cards)
            if en:
                print(f"- Score calibration: Explore/Adopt avg {pos_avg:.1f} vs Skip avg {skip_avg:.1f}")
            else:
                print(f"- 评分校准：深入/采用均分 {pos_avg:.1f} vs 跳过均分 {skip_avg:.1f}")
            dims_cfg = {
                d["name"]: d["max"]
                for d in ((s["policy"] or {}).get("rubric") or {}).get("dimensions") or []
                if isinstance(d, dict) and is_text(d.get("name")) and is_number(d.get("max")) and d["max"] > 0
            } or dict(DEFAULT_DIMENSIONS)
            best_dim = None
            best_gap = 0.08
            for dim_name, dim_max in dims_cfg.items():
                p_vals = [c["score_breakdown"][dim_name] for c in pos_cards if isinstance(c.get("score_breakdown"), dict) and is_number(c["score_breakdown"].get(dim_name))]
                s_vals = [c["score_breakdown"][dim_name] for c in skip_cards if isinstance(c.get("score_breakdown"), dict) and is_number(c["score_breakdown"].get(dim_name))]
                if p_vals and s_vals:
                    p_mean = sum(p_vals) / len(p_vals)
                    s_mean = sum(s_vals) / len(s_vals)
                    gap = (p_mean - s_mean) / dim_max
                    if gap >= best_gap:
                        best_gap = gap
                        best_dim = (dim_name, dim_max, p_mean, s_mean)
            if best_dim:
                dname, dmax, p_mean, s_mean = best_dim
                if en:
                    print(f'- Preference signal: you favor "{lbl(dname)}" (Explore/Adopt avg {p_mean:.1f}/{dmax} vs Skip {s_mean:.1f}/{dmax})')
                else:
                    print(f"- 偏好信号：你更看重「{dname}」（深入/采用均分 {p_mean:.1f}/{dmax} vs 跳过 {s_mean:.1f}/{dmax}）")
        reasons = Counter(
            str(f.get("reason") or ("No reason given" if en else "未填写"))
            for f in recent
            if f["action"] == "跳过"
        )
        for reason, n in reasons.most_common(5):
            if en:
                print(f"- Skip reason: {reason} ({n})")
            else:
                print(f"- 跳过原因：{reason}（{n} 次）")
    tracked = [c for c in cards if isinstance(c.get("outcome"), dict)]
    if tracked:
        stage_order = {st: idx for idx, st in enumerate(("已成交", "验证中", "暂停", "已放弃"))}
        tracked.sort(key=lambda c: (stage_order.get(c["outcome"].get("stage", ""), 9), -c["score"], c["id"]))
        stage_counts = Counter(c["outcome"].get("stage", "") for c in tracked)
        total_hours = sum(float(c["outcome"].get("hours") or 0) for c in tracked)
        by_cur: dict[str, list[float]] = {}
        for c in tracked:
            o = c["outcome"]
            cur = str(o.get("currency") or "CNY").upper()
            cost_v = float(o.get("cost") or 0)
            rev_v = float(o.get("revenue") or 0)
            acc = by_cur.setdefault(cur, [0.0, 0.0])
            acc[0] += cost_v
            acc[1] += rev_v
        if en:
            print(f"\n### Real-world execution & ROI ({len(tracked)} tracked)")
            summary_stages = " · ".join(f"{lbl(st)} {stage_counts[st]}" for st in ("验证中", "已成交", "暂停", "已放弃") if stage_counts[st])
            print(f"- Stages: {summary_stages}")
            for cur, (tot_cost, tot_rev) in sorted(by_cur.items()):
                net = tot_rev - tot_cost
                hourly = f" (~{fmt_money(net / total_hours, cur)}/h)" if len(by_cur) == 1 and total_hours > 0 and tot_rev > 0 else ""
                print(f"- Totals ({cur}): {total_hours:.1f}h · cost {fmt_money(tot_cost, cur)} · revenue {fmt_money(tot_rev, cur)} · net {fmt_money(net, cur)}{hourly}")
            for c in tracked[:10]:
                o = c["outcome"]
                cur = str(o.get("currency") or "CNY").upper()
                note_part = f' — {o["note"]}' if o.get("note") else ""
                print(f'- [{lbl(o["stage"])}] {c["id"]} ({c["score"]} pts) · {float(o.get("hours") or 0):.1f}h · cost {fmt_money(float(o.get("cost") or 0), cur)} · rev {fmt_money(float(o.get("revenue") or 0), cur)}{note_part}')
        else:
            print(f"\n### 实战投入与真实收益（{len(tracked)} 个追踪机会）")
            summary_stages = " · ".join(f"{st} {stage_counts[st]}" for st in ("验证中", "已成交", "暂停", "已放弃") if stage_counts[st])
            print(f"- 进展：{summary_stages}")
            for cur, (tot_cost, tot_rev) in sorted(by_cur.items()):
                net = tot_rev - tot_cost
                hourly = f"（约 {fmt_money(net / total_hours, cur)}/小时）" if len(by_cur) == 1 and total_hours > 0 and tot_rev > 0 else ""
                prefix = f"累计（{cur}）" if len(by_cur) > 1 else "累计"
                print(f"- {prefix}：投入 {total_hours:.1f} 小时 · 成本 {fmt_money(tot_cost, cur)} · 实际收入 {fmt_money(tot_rev, cur)} · 净收益 {fmt_money(net, cur)}{hourly}")
            for c in tracked[:10]:
                o = c["outcome"]
                cur = str(o.get("currency") or "CNY").upper()
                note_part = f' — {o["note"]}' if o.get("note") else ""
                print(f'- [{o["stage"]}] {c["id"]}（{c["score"]} 分）· {float(o.get("hours") or 0):.1f}h · 成本 {fmt_money(float(o.get("cost") or 0), cur)} · 收入 {fmt_money(float(o.get("revenue") or 0), cur)}{note_part}')
    if active:
        if en:
            print(f"\n### Active pipeline ({len(active)})")
            for c in active[:10]:
                print(f'- [{lbl(c["status"])}] {c["id"]} ({c["score"]} pts) · {c["title"]}')
        else:
            print(f"\n### 待跟进机会（{len(active)} 张）")
            for c in active[:10]:
                print(f'- [{c["status"]}] {c["id"]}（{c["score"]} 分）· {c["title"]}')
    return 0


def replace_json(path: Path, content: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    f = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(f.name)
    try:
        with f:
            f.write(content)
        if os.name == "posix":
            if path.exists():
                mode = stat.S_IMODE(path.stat().st_mode)
            else:
                current_umask = os.umask(0o077)
                try:
                    mode = 0o666 & ~current_umask
                finally:
                    os.umask(current_umask)
            os.chmod(tmp, mode)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def cmd_outcome(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    rep, s = validate_dir(d)
    if rep.errors:
        print_report(rep, d)
        return 1
    cards = {c["id"]: c for c in s["cards_data"]}
    if args.card not in cards:
        print(f"找不到卡片编号：{args.card}", file=sys.stderr)
        return 1
    raw_stage = (args.stage or "").strip()
    stage = OUTCOME_ALIASES.get(raw_stage.lower(), raw_stage)
    if stage not in OUTCOME_STAGES:
        print(f"阶段无效：{args.stage!r}，应为 {' / '.join(OUTCOME_STAGES)}（或 testing / won / paused / dropped）", file=sys.stderr)
        return 1
    for flag, val in (("--hours", args.hours), ("--cost", args.cost), ("--revenue", args.revenue)):
        if val is not None and (not math.isfinite(val) or val < 0):
            print(f"{flag} 必须是非负数字", file=sys.stderr)
            return 1
    card = cards[args.card]
    prev = card.get("outcome") if isinstance(card.get("outcome"), dict) else {}
    currency = (args.currency or prev.get("currency") or "CNY").strip().upper()
    if not currency:
        print("--currency 不能为空", file=sys.stderr)
        return 1
    outcome = {
        "stage": stage,
        "hours": float(args.hours) if args.hours is not None else float(prev.get("hours") or 0),
        "cost": float(args.cost) if args.cost is not None else float(prev.get("cost") or 0),
        "revenue": float(args.revenue) if args.revenue is not None else float(prev.get("revenue") or 0),
        "currency": currency,
        "note": args.note.strip() if args.note is not None else str(prev.get("note") or ""),
        "updated_at": today_cst().isoformat(),
    }
    card["outcome"] = outcome
    state = s["state"]
    state_changed = False
    if stage in ("验证中", "已成交") and card.get("status") == "未确认":
        card["status"] = "采用"
        if state.get("feedback_log") is None:
            state["feedback_log"] = []
        state["feedback_log"].append(dict(
            date=today_cst().isoformat(),
            card_id=args.card,
            action="采用",
            reason=outcome["note"] or f"进入实战：{stage}",
        ))
        state_changed = True
    try:
        cp = (d / "cards.json").resolve()
        cards_bytes = (json.dumps(s["cards_raw"], ensure_ascii=False, indent=2) + "\n").encode()
        if state_changed:
            sp = (d / "state.json").resolve()
            original = cp.read_bytes()
            state_bytes = (json.dumps(state, ensure_ascii=False, indent=2) + "\n").encode()
            replace_json(cp, cards_bytes)
            try:
                replace_json(sp, state_bytes)
            except OSError:
                replace_json(cp, original)
                raise
        else:
            replace_json(cp, cards_bytes)
    except OSError as exc:
        print(f"保存实战结果失败：{exc}", file=sys.stderr)
        return 1
    sync_note = "（状态已自动同步为：采用）" if state_changed else ""
    print(
        f'已记录 {args.card} 实战进展：[{stage}] {outcome["hours"]:.1f}h · '
        f'成本 {fmt_money(outcome["cost"], currency)} · 收入 {fmt_money(outcome["revenue"], currency)}{sync_note}，'
        "运行 render 刷新看板"
    )
    return 0


# ---------------------------------------------------------------- fetch

def strip_html(raw: str, max_len: int = 260) -> str:
    text = TAG_RE.sub(" ", unescape(raw or ""))
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def parse_iso_datetime(text: str) -> datetime | None:
    s = (text or "").strip()
    if not s:
        return None
    if s.endswith(("Z", "z")):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        try:
            dt = parsedate_to_datetime(text)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            return None


def to_cst_str(dt: datetime | None) -> str:
    if dt is None:
        return ""
    return dt.astimezone(CST_TZ).strftime("%Y-%m-%d %H:%M")


def fetch_url(url: str, timeout: int = 15, extra_headers: dict | None = None) -> bytes:
    problem = check_url(url)
    if problem:
        raise ValueError(f"无效 URL（{url}）：{problem}")
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json, application/atom+xml, application/rss+xml, text/xml;q=0.9, */*;q=0.5"}
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = resp.read(MAX_FETCH_BYTES + 1)
        if len(data) > MAX_FETCH_BYTES:
            raise ValueError(f"响应体积超过上限（{MAX_FETCH_BYTES // 1024} KB）")
        return data


def parse_feed_xml(xml_text: str, source_name: str, cutoff_utc: datetime) -> list[dict]:
    root = ET.fromstring(xml_text)
    items: list[dict] = []
    local = lambda tag: tag.rsplit("}", 1)[-1].lower()
    root_name = local(root.tag)

    if root_name == "feed":
        for entry in root:
            if local(entry.tag) != "entry":
                continue
            eid = title = url = author = pub = summary = ""
            for child in entry:
                cname = local(child.tag)
                if cname == "id" and child.text:
                    eid = child.text.strip()
                elif cname == "title" and child.text:
                    title = strip_html(child.text, 180)
                elif cname == "link":
                    href = (child.attrib.get("href") or "").strip()
                    rel = (child.attrib.get("rel") or "alternate").lower()
                    if href and (not url or rel == "alternate"):
                        url = href
                elif cname == "author":
                    for sub in child:
                        if local(sub.tag) == "name" and sub.text:
                            author = sub.text.strip()
                elif cname in ("published", "updated") and child.text and not pub:
                    pub = child.text.strip()
                elif cname in ("summary", "content") and child.text and not summary:
                    summary = strip_html(child.text)
            dt = parse_iso_datetime(pub)
            if dt and dt < cutoff_utc:
                continue
            if not title or check_url(url):
                continue
            items.append({
                "source_id": f"{source_name}:{eid or url}",
                "source": source_name,
                "title": title,
                "url": url,
                "author": author or source_name,
                "published_cst": to_cst_str(dt),
                "metrics": "",
                "snippet": summary,
            })
        return items

    for item in root.iter():
        if local(item.tag) != "item":
            continue
        guid = title = url = author = pub = summary = ""
        for child in item:
            cname = local(child.tag)
            if cname == "guid" and child.text:
                guid = child.text.strip()
            elif cname == "title" and child.text:
                title = strip_html(child.text, 180)
            elif cname == "link" and child.text:
                url = child.text.strip()
            elif cname in ("author", "creator") and child.text and not author:
                author = child.text.strip()
            elif cname in ("pubdate", "date", "published") and child.text and not pub:
                pub = child.text.strip()
            elif cname in ("description", "encoded", "summary") and child.text and not summary:
                summary = strip_html(child.text)
        dt = parse_iso_datetime(pub)
        if dt and dt < cutoff_utc:
            continue
        if not title or check_url(url):
            continue
        items.append({
            "source_id": f"{source_name}:{guid or url}",
            "source": source_name,
            "title": title,
            "url": url,
            "author": author or source_name,
            "published_cst": to_cst_str(dt),
            "metrics": "",
            "snippet": summary,
        })
    return items


def fetch_hn(cutoff_utc: datetime, query: str, limit: int, timeout: int) -> list[dict]:
    params = {
        "tags": "(show_hn,ask_hn)",
        "numericFilters": f"created_at_i>{int(cutoff_utc.timestamp())}",
        "hitsPerPage": str(max(1, min(limit, 50))),
    }
    if query:
        params["query"] = query
    url = "https://hn.algolia.com/api/v1/search?" + urlencode(params)
    payload = json.loads(fetch_url(url, timeout=timeout).decode("utf-8", errors="replace"))
    out: list[dict] = []
    for hit in payload.get("hits") or []:
        oid = str(hit.get("objectID") or "").strip()
        title = (hit.get("title") or "").strip()
        if not oid or not title:
            continue
        discussion = f"https://news.ycombinator.com/item?id={oid}"
        raw_url = (hit.get("url") or "").strip()
        item_url = raw_url if not check_url(raw_url) else discussion
        ts = hit.get("created_at_i")
        dt = datetime.fromtimestamp(ts, tz=timezone.utc) if isinstance(ts, (int, float)) else parse_iso_datetime(hit.get("created_at") or "")
        pts = hit.get("points") or 0
        comments = hit.get("num_comments") or 0
        out.append({
            "source_id": f"hn:{oid}",
            "source": "hn",
            "title": title,
            "url": item_url,
            "discussion_url": discussion,
            "author": str(hit.get("author") or "HN"),
            "published_cst": to_cst_str(dt),
            "metrics": f"{pts} pts · {comments} comments",
            "snippet": strip_html(hit.get("story_text") or ""),
        })
    return out


def fetch_github(cutoff_utc: datetime, query: str, limit: int, timeout: int) -> list[dict]:
    since = cutoff_utc.strftime("%Y-%m-%d")
    q_parts = [f"created:>={since}", "stars:>=10"]
    if query:
        q_parts.insert(0, query)
    params = {"q": " ".join(q_parts), "sort": "stars", "order": "desc", "per_page": str(max(1, min(limit, 30)))}
    url = "https://api.github.com/search/repositories?" + urlencode(params)
    extra = {"Accept": "application/vnd.github+json"}
    token = os.environ.get("GITHUB_TOKEN") or ""
    if token.strip():
        extra["Authorization"] = f"Bearer {token.strip()}"
    payload = json.loads(fetch_url(url, timeout=timeout, extra_headers=extra).decode("utf-8", errors="replace"))
    out: list[dict] = []
    for repo in payload.get("items") or []:
        rid = repo.get("id")
        full_name = (repo.get("full_name") or "").strip()
        html_url = (repo.get("html_url") or "").strip()
        if not rid or not full_name or check_url(html_url):
            continue
        dt = parse_iso_datetime(repo.get("created_at") or "")
        stars = repo.get("stargazers_count") or 0
        forks = repo.get("forks_count") or 0
        lang = f" · {repo['language']}" if repo.get("language") else ""
        owner = (repo.get("owner") or {}).get("login") or full_name.split("/")[0]
        out.append({
            "source_id": f"gh:{rid}",
            "source": "github",
            "title": full_name,
            "url": html_url,
            "author": str(owner),
            "published_cst": to_cst_str(dt),
            "metrics": f"{stars} stars · {forks} forks{lang}",
            "snippet": strip_html(repo.get("description") or ""),
        })
    return out


def fetch_producthunt(cutoff_utc: datetime, limit: int, timeout: int) -> list[dict]:
    xml_text = fetch_url("https://www.producthunt.com/feed", timeout=timeout).decode("utf-8", errors="replace")
    return parse_feed_xml(xml_text, "producthunt", cutoff_utc)[:limit]


def cmd_fetch(args) -> int:
    if not 1 <= args.hours <= 720:
        print("--hours 必须在 1 到 720 之间", file=sys.stderr)
        return 1
    if not 1 <= args.limit <= 100:
        print("--limit 必须在 1 到 100 之间", file=sys.stderr)
        return 1
    raw_sources = [x.strip().lower() for x in args.sources.split(",") if x.strip()]
    invalid = [x for x in raw_sources if x not in FETCH_SOURCES]
    if not raw_sources or invalid:
        print(f"未知来源：{', '.join(invalid or ['(空)'])}，可选：{', '.join(FETCH_SOURCES)}", file=sys.stderr)
        return 1

    d = Path(args.dir).expanduser().resolve()
    seen_ids: set[str] = set()
    existing_urls: set[tuple] = set()
    policy_feeds: list[str] = []

    if (d / "state.json").is_file():
        rep = Report()
        st = load_json(d / "state.json", rep)
        if isinstance(st, dict):
            for key in ("seen_ids", "seen_post_ids"):
                for item in st.get(key) or []:
                    seen_ids.add(str(item))
    if (d / "cards.json").is_file():
        rep = Report()
        raw_cards = load_json(d / "cards.json", rep)
        card_list = raw_cards.get("cards") if isinstance(raw_cards, dict) else raw_cards
        if isinstance(card_list, list):
            for c in card_list:
                if isinstance(c, dict) and not check_url(c.get("source_url")):
                    existing_urls.add(canonical_source_key(c["source_url"]))
    if (d / "policy.json").is_file():
        rep = Report()
        pol = load_json(d / "policy.json", rep)
        if isinstance(pol, dict) and isinstance(pol.get("feeds"), list):
            policy_feeds = [u for u in pol["feeds"] if isinstance(u, str) and not check_url(u)]

    feed_urls = list(dict.fromkeys(policy_feeds + (args.feed or [])))
    for u in args.feed or []:
        problem = check_url(u)
        if problem:
            print(f"--feed URL 格式错误（{u}）：{problem}", file=sys.stderr)
            return 1

    now_utc = datetime.now(timezone.utc)
    cutoff_utc = now_utc - timedelta(hours=args.hours)
    buckets: list[list[dict]] = []
    sources_ok: list[str] = []
    sources_failed: list[str] = []
    per_source = max(5, min(args.limit, 25))

    for src in raw_sources:
        if src == "rss":
            for idx, feed_url in enumerate(feed_urls):
                host = urlparse(feed_url).netloc.lower() or f"rss-{idx + 1}"
                try:
                    xml_text = fetch_url(feed_url, timeout=args.timeout).decode("utf-8", errors="replace")
                    buckets.append(parse_feed_xml(xml_text, f"rss:{host}", cutoff_utc)[:per_source])
                    sources_ok.append(f"rss:{host}")
                except (urllib.error.URLError, TimeoutError, OSError, ET.ParseError, ValueError) as exc:
                    sources_failed.append(f"rss:{host}: {exc}")
            continue
        try:
            if src == "hn":
                buckets.append(fetch_hn(cutoff_utc, args.query, per_source, args.timeout))
            elif src == "github":
                buckets.append(fetch_github(cutoff_utc, args.query, per_source, args.timeout))
            elif src == "ph":
                buckets.append(fetch_producthunt(cutoff_utc, per_source, args.timeout))
            sources_ok.append(src)
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError, ET.ParseError, ValueError) as exc:
            sources_failed.append(f"{src}: {exc}")

    # Filter out already-seen/existing items per bucket first, then round-robin
    # across sources so a single noisy feed never starves other sources.
    skipped_seen = 0
    fresh_buckets: list[list[dict]] = []
    for b in buckets:
        fresh: list[dict] = []
        for item in b:
            sid = str(item.get("source_id") or "")
            u_key = canonical_source_key(item["url"])
            if (sid and sid in seen_ids) or u_key in existing_urls:
                skipped_seen += 1
                continue
            fresh.append(item)
        if fresh:
            fresh_buckets.append(fresh)

    cursors = [0] * len(fresh_buckets)
    deduped: list[dict] = []
    batch_urls: set[tuple] = set()
    while len(deduped) < args.limit:
        progressed = False
        for i, b in enumerate(fresh_buckets):
            while cursors[i] < len(b):
                item = b[cursors[i]]
                cursors[i] += 1
                u_key = canonical_source_key(item["url"])
                if u_key in batch_urls:
                    skipped_seen += 1
                    continue
                batch_urls.add(u_key)
                deduped.append(item)
                progressed = True
                break
            if len(deduped) >= args.limit:
                break
        if not progressed:
            break

    out = Path(args.out).expanduser() if args.out else d / "candidates.json"
    if not out.is_absolute():
        out = Path.cwd() / out
    result = {
        "fetched_at_cst": to_cst_str(now_utc),
        "window_hours": args.hours,
        "query": args.query,
        "sources_ok": sources_ok,
        "sources_failed": sources_failed,
        "skipped_seen": skipped_seen,
        "candidates": deduped,
    }
    try:
        replace_json(out, (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
    except OSError as exc:
        print(f"写入候选文件失败：{exc}", file=sys.stderr)
        return 1

    en = args.lang == "en"
    for fail in sources_failed:
        print(f"  [警告] 采集失败 {fail}" if not en else f"  [warn] fetch failed: {fail}", file=sys.stderr)
    if en:
        print(f"## Raw Candidates · last {args.hours}h ({len(deduped)} new, {skipped_seen} deduplicated)")
        print(f"Saved to: {out}")
        print("Note: These are unverified public signals. Open and verify original sources before scoring or adding to cards.json.")
    else:
        print(f"## 公开候选线索 · 近 {args.hours} 小时（新增 {len(deduped)} 条，去重跳过 {skipped_seen} 条）")
        print(f"已保存：{out}")
        print("提示：以下为未核验的原始线索，请逐条打开原页面核实并按评分规则筛选后再写入 cards.json。")
    for idx, item in enumerate(deduped, 1):
        meta = " · ".join(part for part in (item["source"], item["published_cst"], item["metrics"]) if part)
        print(f"\n{idx}. **{item['title']}** ({meta})")
        print(f"   - {item['url']}")
        if item.get("discussion_url") and item["discussion_url"] != item["url"]:
            print(f"   - Discussion: {item['discussion_url']}" if en else f"   - 讨论帖：{item['discussion_url']}")
        if item.get("snippet"):
            print(f"   - {item['snippet']}")
    if not sources_ok and sources_failed:
        return 1
    return 0


def cmd_feedback(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    rep, s = validate_dir(d)
    if rep.errors:
        print_report(rep, d)
        return 1
    cards = {c["id"]: c for c in s["cards_data"]}
    updates: dict[str, tuple[str, str]] = {}
    if args.text is not None:
        if args.action or args.reason:
            print("批量反馈只接受 --text，单卡备注请用 --card 和 --action（也可直接在 --text 中写“跳过 IG-001：原因”）", file=sys.stderr)
            return 1
        for item in (x.strip() for x in re.split(r"[；;\n]", args.text) if x.strip()):
            parsed = parse_feedback_item(item)
            if not parsed or parsed[1] not in cards or parsed[1] in updates:
                print(f"反馈无效，请检查动作、卡片编号或重复项：{item}", file=sys.stderr)
                return 1
            updates[parsed[1]] = (parsed[0], parsed[2])
    else:
        if not args.action:
            print("单卡反馈必须同时提供 --card 和 --action（深入 / 采用 / 保留 / 跳过）", file=sys.stderr)
            return 1
        action = ACTION_ALIASES.get(args.action.strip().lower(), args.action.strip())
        if action not in FEEDBACK_ACTIONS or args.card not in cards:
            print(f"反馈无效，请检查动作或卡片编号：{(args.action, args.card)}", file=sys.stderr)
            return 1
        updates[args.card] = (action, args.reason.strip())
    if not updates:
        print("未收到反馈", file=sys.stderr)
        return 1
    state = s["state"]
    if state.get("feedback_log") is None:
        state["feedback_log"] = []
    log = state["feedback_log"]
    last = {f["card_id"]: f for f in log}
    changed = 0
    for cid, (action, reason) in updates.items():
        previous = last.get(cid, {})
        if cards[cid].get("status") == action and previous.get("action") == action:
            if not reason or previous.get("reason") == reason:
                continue
        cards[cid]["status"] = action
        log.append(dict(date=today_cst().isoformat(), card_id=cid, action=action, reason=reason))
        changed += 1
    if changed:
        try:
            cp, sp = (d / "cards.json").resolve(), (d / "state.json").resolve()
            original = cp.read_bytes()
            cards_bytes = (json.dumps(s["cards_raw"], ensure_ascii=False, indent=2) + "\n").encode()
            state_bytes = (json.dumps(state, ensure_ascii=False, indent=2) + "\n").encode()
            replace_json(cp, cards_bytes)
            try:
                replace_json(sp, state_bytes)
            except OSError:
                replace_json(cp, original)
                raise
        except OSError as exc:
            print(f"保存反馈失败：{exc}", file=sys.stderr)
            return 1
    print(f"已更新 {changed} 张卡片，运行 render 刷新看板")
    return 0


def cmd_validate(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    rep, s = validate_dir(d, strict=args.strict)
    print_report(rep, d)
    if not rep.errors:
        print(f"  卡片 {s['cards']} 张（优先提案 {s['priority']}，讨论候选 {s['discussion']}），图谱 {s['nodes']} 个节点、{s['edges']} 条边")
    return 1 if rep.errors else 0


def safe_json(obj) -> str:
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return (
        text.replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("&", "\\u0026")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029")
    )


def human_size(n: int) -> str:
    return f"{n} 字节（{n / 1024:.1f} KB）"


def readonly_preview(cards: list) -> str:
    parts = [
        '<main style="max-width:760px;margin:auto;padding:20px;line-height:1.65;overflow-wrap:anywhere">',
        '<h1>信息差雷达 · 只读预览</h1>',
        '<p>如需筛选、标记或查看图谱，请用浏览器打开原始 HTML 文件。</p>',
    ]
    if not cards:
        parts.append("<p>暂无机会卡。</p>")
    for card in cards:
        if not isinstance(card, dict):
            continue

        def field(key):
            return escape(str(card.get(key) or ""))

        fit, _ = fit_text(card)
        parts.append(
            '<article style="border-top:1px solid #8291a6;padding:12px 0">'
            f'<h2>{field("id")} · {field("title")}</h2>'
            f'<p><strong>{field("score")} 分 · {field("tier")}</strong> · {field("verification_status")} · {field("report_date")}</p>'
            f'<p><strong>信息差</strong>　{field("info_gap")}</p>'
            + (f'<p><strong>与你的匹配</strong>　{escape(str(fit))}</p>' if is_text(fit) else '')
            + f'<p><strong>最小验证一步</strong>　{field("first_step")}</p>'
            f'<p><strong>风险与成本</strong>　{field("risks_and_cost")}</p>'
        )
        if not check_url(card.get("source_url")):
            parts.append(f'<a href="{field("source_url")}">查看原始来源 ↗</a>')
        parts.append("</article>")
    return "".join(parts) + "</main>"


def render_failure(out: Path, reason: str) -> int:
    print(f"渲染已取消：{reason}", file=sys.stderr)
    if out.is_file():
        print(f"旧看板未更新：{out}", file=sys.stderr)
    return 1


def render_summary(s: dict, out: Path, template: str) -> int:
    if not TEMPLATE.exists():
        return render_failure(out, f"缺少模板：{TEMPLATE}")
    count = template.count(MARKER)
    if count != 1:
        return render_failure(out, f"模板中应恰好有 1 个数据占位符，实际找到 {count} 个")
    graph = s["graph"] if isinstance(s["graph"], dict) else {}
    graph = dict(graph)
    graph.setdefault("nodes", [])
    graph.setdefault("edges", [])
    policy = s["policy"] if isinstance(s["policy"], dict) else {}
    state = s["state"] if isinstance(s["state"], dict) else {}
    data = {"cards": s["cards_data"], "policy": policy, "state": state, "graph": graph}
    if "demoEn" in s:
        data["demoEn"] = s["demoEn"]
        preview = (
            '<meta property="og:title" content="Info Gap Radar · 信息差雷达">'
            '<meta property="og:description" content="Explore three sample opportunities, check the evidence and copy a prompt for your own AI assistant.">'
            '<meta property="og:image" content="https://raw.githubusercontent.com/Mingo-318/info-gap-radar/main/docs/demo-en.png">'
            '<meta name="twitter:card" content="summary_large_image">'
        )
        template = template.replace("</head>", preview + "</head>", 1)
    # React replaces this content on mount. Script-blocking previews keep it.
    template = template.replace('<div id="root"></div>',
                                '<div id="root">' + readonly_preview(data["cards"]) + '</div>', 1)
    target_path = out
    if out.is_symlink():
        try:
            target_path = out.resolve()
            if target_path.is_symlink():
                raise OSError("软链接循环")
        except (OSError, RuntimeError) as exc:
            print(f"渲染已取消：无法解析软链接 {out}：{exc}", file=sys.stderr)
            return 1
    tmp = None
    try:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=target_path.parent,
                                         suffix=".tmp", delete=False) as f:
            tmp = Path(f.name)
            f.write(template.replace(MARKER, safe_json(data), 1))
        if os.name == "posix":
            if target_path.exists():
                mode = stat.S_IMODE(target_path.stat().st_mode)
            else:
                current_umask = os.umask(0o077)
                try:
                    mode = 0o666 & ~current_umask
                finally:
                    os.umask(current_umask)
            os.chmod(tmp, mode)
        size = tmp.stat().st_size
        os.replace(tmp, target_path)
        tmp = None
    except (OSError, UnicodeError) as exc:
        return render_failure(out, f"写入 {out} 失败：{exc}")
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
    print(f"已生成：{out}")
    print(f"  卡片 {s['cards']} 张 · 优先提案 {s['priority']} 张 · 讨论候选 {s['discussion']} 张")
    print(f"  图谱 {len(graph['nodes'])} 个节点 · {len(graph['edges'])} 条边")
    print(f"  文件大小 {human_size(size)}")
    return 0


def cmd_render(args) -> int:
    d = Path(args.dir).expanduser().resolve()
    out = Path(args.out).expanduser() if args.out else d / "radar.html"
    if not out.is_absolute():
        out = Path.cwd() / out
    template = TEMPLATE.read_text(encoding="utf-8") if TEMPLATE.exists() else ""
    if args.skip_validate:
        rep = Report()
        cards = load_json(d / "cards.json", rep)
        policy = load_json(d / "policy.json", rep)
        state = load_json(d / "state.json", rep)
        graph = load_json(d / "graph.json", rep) if (d / "graph.json").exists() else {}
        if rep.errors:
            print_report(rep, d)
            return render_failure(out, "--skip-validate 只能跳过规则校验，JSON 仍必须可读取。")
        card_list = cards.get("cards") if isinstance(cards, dict) else cards
        if not isinstance(card_list, list):
            return render_failure(out, "cards.json 必须是数组。")
        print("注意：已使用 --skip-validate 跳过规则校验。")
        if "<body>" not in template:
            return render_failure(out, "模板缺少 <body>，无法显示跳过校验提示。")
        banner = (
            '<div role="alert" data-unvalidated style="position:relative;z-index:1;'
            'background:#ffcf54;color:#291800;text-align:center;padding:12px 16px;line-height:1.6">'
            '<strong>当前看板数据未经规则校验，结果仅供参考，请勿直接作为合规提案使用</strong>'
            '<br>请去掉 --skip-validate，重新执行 validate 和 render。</div>'
        )
        template = template.replace("<body>", "<body>" + banner, 1)
        s = {
            "cards_data": card_list,
            "cards": len(card_list),
            "priority": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "优先提案"),
            "discussion": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "讨论候选"),
            "policy": policy, "state": state, "graph": graph,
        }
    else:
        rep, s = validate_dir(d, strict=args.strict)
        if rep.errors:
            print_report(rep, d)
            return render_failure(out, "请先修复以上错误（或显式使用 --skip-validate）。")
        for w in rep.warnings:
            print(f"  [警告] {w}")
    return render_summary(s, out, template)


def cmd_demo(args) -> int:
    out = Path(args.out).expanduser() if args.out else KIT / "radar-demo.html"
    if not out.is_absolute():
        out = Path.cwd() / out
    rep = Report()
    demo_en = load_json(EXAMPLES / "demo.en.json", rep)
    if not isinstance(demo_en, dict) or not {"cards", "state", "graph", "policy"} <= demo_en.keys():
        rep.err("demo.en.json", "英文示例缺少必要数据")
    policy = load_json(EXAMPLES / "policy.example.json", rep)
    cards = load_json(EXAMPLES / "cards.example.json", rep)
    graph = load_json(EXAMPLES / "graph.example.json", rep)
    state = load_json(EXAMPLES / "state.example.json", rep)
    if not rep.errors:
        en_dims = validate_policy(demo_en["policy"], rep)
        en_ids = validate_cards(demo_en["cards"], en_dims, demo_en["policy"], rep)
        validate_graph(demo_en["graph"], en_ids, rep)
        validate_state(demo_en["state"], en_ids, rep)
        rep.warnings = ["English demo: " + w for w in rep.warnings]
        dims = validate_policy(policy, rep)
        ids = validate_cards(cards, dims, policy, rep)
        validate_graph(graph, ids, rep)
        validate_state(state, ids, rep)
    if rep.errors:
        for e in rep.errors:
            print(f"  [错误] {e}")
        print("示例数据校验失败，未生成 demo。", file=sys.stderr)
        return 1
    for w in rep.warnings:
        print(f"  [警告] {w}")
    card_list = cards.get("cards") if isinstance(cards, dict) else cards
    s = {
        "cards_data": card_list,
        "cards": len(card_list),
        "priority": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "优先提案"),
        "discussion": sum(1 for c in card_list if isinstance(c, dict) and c.get("tier") == "讨论候选"),
        "policy": policy, "state": state, "graph": graph, "demoEn": demo_en,
    }
    template = TEMPLATE.read_text(encoding="utf-8") if TEMPLATE.exists() else ""
    rc = render_summary(s, out, template)
    if rc == 0:
        print("  示例数据已通过校验。用浏览器直接打开该文件即可体验卡片 / 表格 / 知识图谱。")
    return rc


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="radar_cli.py", description="信息差雷达：初始化、校验、渲染三合一离线看板（仅需 Python 3 标准库）")
    sub = p.add_subparsers(dest="command", required=True)

    a = sub.add_parser("init", help="从 examples/ 初始化工作区")
    a.add_argument("--dir", default="./workspace", help="工作区目录（默认 ./workspace）")
    a.add_argument("--force", action="store_true", help="覆盖已有文件")
    a.add_argument("--blank", action="store_true", help="不带示例卡、画像和扫描历史")
    a.set_defaults(func=cmd_init)

    brief = sub.add_parser("brief", help="输出最近一期或指定日期的 Markdown 简报")
    brief.add_argument("--date", help="报告日期 YYYY-MM-DD")
    brief.add_argument("--lang", choices=("zh", "en"), default="zh", help="输出语言（zh / en，默认 zh）")
    review = sub.add_parser("review", help="复盘近期决策与跳过原因")
    review.add_argument("--days", type=int, default=7, help="最近几天（含今天）")
    review.add_argument("--lang", choices=("zh", "en"), default="zh", help="输出语言（zh / en，默认 zh）")
    feedback = sub.add_parser("feedback", help="记录单卡反馈或粘贴看板复制的反馈")
    target = feedback.add_mutually_exclusive_group(required=True)
    target.add_argument("--card", help="卡片编号")
    target.add_argument("--text", help="例如：采用 IG-001；跳过 IG-002：预算不足")
    feedback.add_argument("--action", help="深入 / 采用 / 保留 / 跳过")
    feedback.add_argument("--reason", default="", help="单卡反馈原因")
    for command in (brief, review, feedback):
        command.add_argument("--dir", default="./workspace", help="工作区目录")
        command.set_defaults(func=cmd_feedback if command is feedback else cmd_report)

    outcome = sub.add_parser("outcome", help="记录机会的实战进展、耗时、成本与真实收益")
    outcome.add_argument("--dir", default="./workspace", help="工作区目录（默认 ./workspace）")
    outcome.add_argument("--card", required=True, help="卡片编号")
    outcome.add_argument("--stage", required=True, help="验证中 / 已成交 / 暂停 / 已放弃（也接受 testing / won / paused / dropped）")
    outcome.add_argument("--hours", type=float, default=None, help="累计投入小时数")
    outcome.add_argument("--cost", type=float, default=None, help="累计成本")
    outcome.add_argument("--revenue", type=float, default=None, help="实际收入")
    outcome.add_argument("--currency", default=None, help="货币代码（默认 CNY，如 USD）")
    outcome.add_argument("--note", default=None, help="实战结果与复盘说明")
    outcome.set_defaults(func=cmd_outcome)

    fetch = sub.add_parser("fetch", help="从公开接口/RSS 自动采集候选线索并按历史记录去重（仅写 candidates.json）")
    fetch.add_argument("--dir", default="./workspace", help="工作区目录（默认 ./workspace）")
    fetch.add_argument("--sources", default="hn,github,ph,rss", help="采集来源，逗号分隔：hn,github,ph,rss")
    fetch.add_argument("--hours", type=int, default=72, help="回看小时数（1–720，默认 72）")
    fetch.add_argument("--limit", type=int, default=30, help="最多保留候选数（1–100，默认 30）")
    fetch.add_argument("--query", default="", help="可选关键词（用于 HN 和 GitHub 过滤）")
    fetch.add_argument("--feed", action="append", default=[], help="追加自定义 RSS/Atom 订阅地址，可多次传入")
    fetch.add_argument("--timeout", type=int, default=15, help="单个来源超时秒数（默认 15）")
    fetch.add_argument("--out", default=None, help="输出文件路径（默认 <dir>/candidates.json）")
    fetch.add_argument("--lang", choices=("zh", "en"), default="zh", help="输出语言（zh / en，默认 zh）")
    fetch.set_defaults(func=cmd_fetch)

    b = sub.add_parser("validate", help="校验工作区中的 4 个 JSON 文件")
    b.add_argument("--dir", default="./workspace", help="工作区目录（默认 ./workspace）")
    b.add_argument("--strict", action="store_true", help="把警告也当作错误")
    b.set_defaults(func=cmd_validate)

    c = sub.add_parser("render", help="校验通过后生成单文件离线 HTML")
    c.add_argument("--dir", default="./workspace", help="工作区目录（默认 ./workspace）")
    c.add_argument("--out", default=None, help="输出文件（默认 <dir>/radar.html）")
    c.add_argument("--skip-validate", action="store_true", help="跳过规则校验（JSON 仍须可读取）")
    c.add_argument("--strict", action="store_true", help="把警告也当作错误")
    c.set_defaults(func=cmd_render)

    e = sub.add_parser("demo", help="用 examples/ 的示例数据生成 radar-demo.html")
    e.add_argument("--out", default=None, help="输出文件（默认工具包目录下的 radar-demo.html）")
    e.set_defaults(func=cmd_demo)
    return p


def main(argv=None) -> int:
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
