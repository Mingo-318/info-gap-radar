import { english, tr, labelFor, switchLanguage } from "./i18n";
import { createPortal } from "react-dom";
import enPrompt from "../../PROMPT_LITE.en.md?raw";
import zhPrompt from "../../PROMPT_LITE.md?raw";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { Command } from "cmdk";
import {
  useFloating,
  autoUpdate,
  offset,
  flip,
  shift,
  useHover,
  useClick,
  useDismiss,
  useRole,
  useInteractions,
  FloatingPortal,
} from "@floating-ui/react";
import { Toaster, toast } from "sonner";
import NumberFlow from "@number-flow/react";
import { STATUSES, type Card, type CardOutcome, type Dimension, type FeedbackEntry, type RadarData, type Status } from "./types";
import { Backdrop, RadarScope, shock } from "./fx";
import { GraphView, TYPE_META, type GraphData } from "./GraphView";

const STATUS_KEY = "info-gap-radar-status-v2:" + location.pathname;
const THEME_KEY = "info-gap-radar-theme-v3";
const VIEW_KEY = "info-gap-radar-view";
const FX_KEY = "info-gap-radar-fx-v4";

const SHORT_DIMS: Record<string, string> = {
  变现路径清晰度: "变现路径",
  与现有能力匹配度: "能力匹配",
  信息差新鲜度与窗口期: "信息差",
  启动与验证难度: "启动难度",
  "启动与验证难度（兼职友好）": "启动难度",
  合规与持续性: "合规",
};

type View = "card" | "table" | "graph";
type Marks = Record<string, { status: Status; original: string; source: string; reason?: string }>;

const LEGACY_FIT_KEY = "fit_for_" + String.fromCharCode(119, 117, 95, 109, 101, 110, 103);

function fitOf(card: Card): string {
  const direct = card.fit_for_user;
  if (typeof direct === "string" && direct.trim()) return direct;
  const legacy = (card as unknown as Record<string, unknown>)[LEGACY_FIT_KEY];
  return typeof legacy === "string" ? legacy : "";
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable (private mode) */
  }
}

function safeUrl(url?: string) {
  const u = (url || "").trim();
  return /^https?:\/\//i.test(u) ? u : "";
}

function trimCut(cut: string, limit: number) {
  const rev = cut.split("").reverse().join("");
  const m = /[\s，；、（(]/.exec(rev);
  if (m && cut.length - m.index > limit * 0.6) return cut.slice(0, cut.length - m.index);
  return cut;
}

export function firstSentence(text: string, limit = 110) {
  const t = (text || "").trim();
  const zh = /[。！？]/.exec(t);
  let s = t;
  if (zh) {
    s = t.slice(0, zh.index + 1);
  } else {
    const en = /[.!?](?:\s+|$)/.exec(t);
    if (en && en.index > 18) s = t.slice(0, en.index + 1);
  }
  if (s.length > limit) s = trimCut(s.slice(0, limit - 1), limit).replace(/[，；、,;\s]+$/, "") + "…";
  return s;
}

export function firstStepShort(text: string, limit = 110) {
  const t = (text || "").trim();
  const parts = t.split(/(?=\d+）|(?:^|\s)\d+[).]\s+)/).map((p) => p.trim()).filter(Boolean);
  let s = (parts[0] || t).replace(/^\d+(?:）|[).]\s+)/, "").trim();
  if (s.length > limit) s = trimCut(s.slice(0, limit - 1), limit).replace(/[，；、,;\s]+$/, "") + "…";
  return s;
}

function scoreTone(score: number) {
  if (score >= 80) return "hi";
  if (score >= 60) return "mid";
  return "low";
}

function fmtMoney(amount: number, currency = "CNY") {
  const cur = (currency || "CNY").toUpperCase();
  const sign = amount < 0 ? "-" : "";
  const val = Math.abs(amount);
  const num = Math.abs(val - Math.round(val)) < 1e-6
    ? Math.round(val).toLocaleString("en-US")
    : val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (cur === "CNY") return `${sign}¥${num}`;
  if (cur === "USD") return `${sign}$${num}`;
  return `${sign}${cur} ${num}`;
}

function outcomeTone(stage?: string) {
  if (stage === "已成交") return "won";
  if (stage === "验证中") return "testing";
  if (stage === "暂停") return "paused";
  return "dropped";
}

function cardToMarkdown(card: Card, dims: Dimension[]) {
  const breakdown = dims
    .map((d) => `${labelFor(SHORT_DIMS[d.name] || d.name)} ${card.score_breakdown?.[d.name] ?? 0}/${d.max}`)
    .join(" · ");
  const lines = [
    `### ${card.id} · ${card.title} (${card.score}${tr(" 分", " pts")} · ${labelFor(card.tier)})`,
    `- ${tr("核验状态", "Evidence")}: ${labelFor(card.verification_status)} · ${card.source_url}`,
    `- ${tr("评分明细", "Breakdown")}: ${breakdown}`,
    `- ${tr("信息差", "Info gap")}: ${card.info_gap}`,
    `- ${tr("你的切入", "Fit")}: ${fitOf(card)}`,
    `- ${tr("最小验证一步", "First test")}: ${card.first_step}`,
    `- ${tr("风险与成本", "Risks & cost")}: ${card.risks_and_cost}`,
  ];
  if (card.outcome) {
    const o = card.outcome;
    const cur = o.currency || "CNY";
    lines.push(
      `- ${tr("实战进展", "Outcome")}: [${labelFor(o.stage)}] ${Number(o.hours || 0).toFixed(1)}h · ` +
      `${tr("成本", "cost")} ${fmtMoney(Number(o.cost || 0), cur)} · ` +
      `${tr("收入", "revenue")} ${fmtMoney(Number(o.revenue || 0), cur)}` +
      (o.note ? ` — ${o.note}` : ""),
    );
  }
  return lines.join("\n");
}

function OutcomeStrip({ outcome }: { outcome: CardOutcome }) {
  const cur = outcome.currency || "CNY";
  const hours = Number(outcome.hours || 0);
  const cost = Number(outcome.cost || 0);
  const rev = Number(outcome.revenue || 0);
  const net = rev - cost;
  return (
    <div className={"outcome-strip " + outcomeTone(outcome.stage)} data-outcome-strip>
      <span className="outcome-stage">{labelFor(outcome.stage)}</span>
      <span className="outcome-stats">
        {hours > 0 && <span>{hours.toFixed(1)}h</span>}
        <span>{tr("成本", "Cost")} {fmtMoney(cost, cur)}</span>
        <span>{tr("收入", "Rev")} {fmtMoney(rev, cur)}</span>
        {(rev > 0 || cost > 0) && (
          <span className={net >= 0 ? "outcome-net pos" : "outcome-net neg"}>
            {tr("净收益", "Net")} {net > 0 ? "+" : ""}{fmtMoney(net, cur)}
          </span>
        )}
      </span>
      {outcome.note && <span className="outcome-note">{outcome.note}</span>}
    </div>
  );
}

function isStatus(v: string): v is Status {
  return (STATUSES as string[]).includes(v);
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy copy */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

let uidCounter = 0;
function useIdSafe() {
  const ref = useRef<string>("");
  if (!ref.current) ref.current = "r" + ++uidCounter;
  return ref.current;
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/* Segmented control with a smoothly sliding highlight pill. */
function Seg({
  options,
  value,
  onChange,
  label,
  prefix,
  className = "",
  dataAttr,
}: {
  options: { value: string; label: ReactNode; data?: string }[];
  value: string;
  onChange: (v: string) => void;
  label: string;
  prefix?: string;
  className?: string;
  dataAttr?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [ready, setReady] = useState(false);

  const measure = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    const btn = root.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!btn) {
      setPill(null);
      return;
    }
    setPill({ x: btn.offsetLeft, y: btn.offsetTop, w: btn.offsetWidth, h: btn.offsetHeight });
  }, []);

  useLayoutEffect(() => {
    measure();
  }, [measure, value, options.length]);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(root);
    for (const b of Array.from(root.querySelectorAll("button"))) ro.observe(b);
    const t = window.setTimeout(() => setReady(true), 60);
    return () => {
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [measure]);

  return (
    <div ref={ref} className={"seg " + className + (ready ? " ready" : "")} role="group" aria-label={label} data-seg={dataAttr}>
      {prefix && <span className="lbl">{prefix}</span>}
      <span
        className="seg-pill"
        aria-hidden="true"
        style={
          pill
            ? { transform: "translate(" + pill.x + "px," + pill.y + "px)", width: pill.w, height: pill.h, opacity: 1 }
            : { opacity: 0 }
        }
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          {...(dataAttr === "view" ? { "data-view": o.value } : {})}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Score badge + Floating UI popover ---------------- */

function ScoreRing({ score, tone, size }: { score: number; tone: string; size: "lg" | "sm" }) {
  const reduced = usePrefersReducedMotion();
  const [drawn, setDrawn] = useState(reduced);
  useEffect(() => {
    if (reduced) {
      setDrawn(true);
      return;
    }
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return () => cancelAnimationFrame(id);
  }, [reduced]);
  const gid = "sg-" + useIdSafe();
  const r = 25.5;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  const offset = drawn ? c * (1 - pct) : c;
  return (
    <span className={"ring " + tone + (size === "sm" ? " sm" : "")}>
      <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" className="gs0" />
            <stop offset="55%" className="gs1" />
            <stop offset="100%" className="gs2" />
          </linearGradient>
        </defs>
        <g className="ring-orbit">
          <circle className="ring-outer" cx="32" cy="32" r="30.5" />
          <circle className="ring-outer-arc" cx="32" cy="32" r="30.5" />
        </g>
        <circle className="ring-track" cx="32" cy="32" r={r} />
        <circle className="ring-ticks" cx="32" cy="32" r="20.5" />
        <circle
          className="ring-val"
          stroke={"url(#" + gid + ")"}
          cx="32"
          cy="32"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform="rotate(-90 32 32)"
        />
      </svg>
      <span className="ring-num">
        <NumberFlow value={score} animated={!reduced} />
      </span>
    </span>
  );
}

function DimBars({ card, dims, animate = true }: { card: Card; dims: Dimension[]; animate?: boolean }) {
  return (
    <div className={"bars" + (animate ? " anim" : "")}>
      {dims.map((d, i) => {
        const val = Number(card.score_breakdown?.[d.name] ?? 0);
        const pct = d.max ? Math.max(0, Math.min(100, Math.round((val * 100) / d.max))) : 0;
        return (
          <div className="bar-row" key={d.name} style={{ "--i": i } as CSSProperties}>
            <span className="bar-name">{labelFor(SHORT_DIMS[d.name] || d.name)}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: pct + "%" }} />
            </span>
            <span className="bar-val">
              {val}
              <small>/{d.max}</small>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function ScoreBadge({ card, dims, size = "lg" }: { card: Card; dims: Dimension[]; size?: "lg" | "sm" }) {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: "bottom-start",
    middleware: [offset(8), flip({ padding: 8 }), shift({ padding: 8 })],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, { move: false, delay: { open: 80, close: 120 } });
  const click = useClick(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "tooltip" });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, click, dismiss, role]);
  const tone = scoreTone(card.score);

  return (
    <>
      <button
        type="button"
        ref={refs.setReference}
        className={"score " + tone + (size === "sm" ? " sm" : "")}
        aria-label={card.id + tr(" 评分 ", " score ") + card.score + tr("，查看五维评分明细", ", show score breakdown")}
        data-score-badge={card.id}
        {...getReferenceProps()}
      >
        <ScoreRing score={card.score} tone={tone} size={size} />
      </button>
      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            className="popover"
            data-score-popover={card.id}
            {...getFloatingProps()}
          >
            <div className="popover-head">
              <b>{card.id}</b>
              <span>
                {card.score}{tr(" 分 · ", " pts · ")}{labelFor(card.tier)}
              </span>
            </div>
            <DimBars card={card} dims={dims} />
            {card.score_reason && <p className="popover-reason">{card.score_reason}</p>}
          </div>
        </FloatingPortal>
      )}
    </>
  );
}

/* ---------------- Shared bits ---------------- */

function StatusSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Status;
  onChange: (id: string, s: Status) => void;
}) {
  return (
    <select
      className="status"
      value={value}
      data-marked={value === "未确认" ? undefined : value}
      data-status-select={id}
      aria-label={id + tr(" 我的标记", " decision")}
      onChange={(e) => onChange(id, e.target.value as Status)}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {labelFor(s)}
        </option>
      ))}
    </select>
  );
}

function CopyButtons({ id, onCopy }: { id: string; onCopy: (text: string, origin?: { x: number; y: number }) => void }) {
  return (
    <div className="copy-group">
      {(["深入", "采用", "跳过"] as const).map((verb) => (
        <button
          key={verb}
          type="button"
          className="btn"
          data-copy-verb={verb}
          onClick={(e) => onCopy(labelFor(verb) + " " + id, { x: e.clientX, y: e.clientY })}
        >
          {tr("复制：", "Copy: ")}{labelFor(verb)} {id}
        </button>
      ))}
    </div>
  );
}

function Details({ card, dims, onCopySummary }: { card: Card; dims: Dimension[]; onCopySummary?: (card: Card) => void }) {
  const links: { label: string; url: string }[] = [];
  const src = safeUrl(card.source_url);
  if (src) links.push({ label: tr("原帖", "Source"), url: src });
  for (const s of card.supporting_sources || []) {
    const u = safeUrl(s.url);
    if (u) links.push({ label: s.label, url: u });
  }
  return (
    <div className="detail-grid">
      <section>
        <h3>{tr("评分拆解", "Score breakdown")}</h3>
        <DimBars card={card} dims={dims} />
        <p className="muted">{card.score_reason}</p>
      </section>
      <section>
        <h3>{tr("完整机会说明", "The opportunity")}</h3>
        <p>{card.opportunity}</p>
        <h3>{tr("信息差（完整）", "What others may miss")}</h3>
        <p>{card.info_gap}</p>
      </section>
      <section>
        <h3>{tr("你的切入方式（完整）", "Why this fits you")}</h3>
        <p>{fitOf(card)}</p>
        <h3>{tr("最小验证步骤（完整）", "First test")}</h3>
        <p>{card.first_step}</p>
      </section>
      <section>
        <h3>{tr("成本与风险", "Costs and risks")}</h3>
        <p>{card.risks_and_cost}</p>
        <h3>{tr("来源明细", "Sources")}</h3>
        <p>
          {card.source_author}{tr("（", " (")}{card.source_handle}{tr("）", ")")} · {card.source_time_cst} {tr("北京时间", "UTC+8")} · {card.metrics}
        </p>
        <p className="muted">
          <b>{tr("核实说明：", "Evidence: ")}</b>
          {card.verification_note}
        </p>
        <div className="detail-foot">
          <p className="links">
            {links.map((l) => (
              <a key={l.url + l.label} href={l.url} target="_blank" rel="noopener noreferrer">
                {l.label} ↗
              </a>
            ))}
          </p>
          {onCopySummary && (
            <button type="button" className="btn xs" data-copy-summary={card.id} onClick={() => onCopySummary(card)}>
              {tr("复制 Markdown 摘要", "Copy Markdown")}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

/* ---------------- Card view ---------------- */

function CardItem({
  card,
  dims,
  status,
  marked,
  reason,
  expanded,
  highlight,
  index,
  onStatus,
  onReason,
  onCopy,
  onCopySummary,
  onToggle,
}: {
  card: Card;
  dims: Dimension[];
  status: Status;
  marked: boolean;
  reason: string;
  expanded: boolean;
  highlight: boolean;
  index: number;
  onStatus: (id: string, s: Status) => void;
  onReason: (id: string, reason: string) => void;
  onCopy: (text: string, origin?: { x: number; y: number }) => void;
  onCopySummary: (card: Card) => void;
  onToggle: (id: string) => void;
}) {
  const tone = scoreTone(card.score);
  const src = safeUrl(card.source_url);
  const priority = card.score >= 80 || card.tier === "优先提案";
  const frame = useRef(0);
  const spot = useRef<HTMLSpanElement>(null);
  const resetTilt = (el: HTMLElement) => {
    cancelAnimationFrame(frame.current);
    el.classList.remove("spot-on");
    el.style.removeProperty("transform");
  };
  useLayoutEffect(() => {
    if (expanded && spot.current?.parentElement) resetTilt(spot.current.parentElement);
  }, [expanded]);
  const onSpot = (e: ReactPointerEvent<HTMLElement>) => {
    if (expanded || e.pointerType !== "mouse" || document.documentElement.dataset.fx === "off" ||
        !window.matchMedia("(min-width: 821px) and (prefers-reduced-motion: no-preference)").matches) return;
    const { currentTarget: el, clientX, clientY } = e;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (!spot.current) return;
      const r = el.getBoundingClientRect();
      const x = clientX - r.left;
      const y = clientY - r.top;
      el.classList.add("spot-on");
      el.style.transform = `perspective(1500px) rotateX(${(0.5 - y / r.height) * 2}deg) rotateY(${(x / r.width - 0.5) * 3}deg)`;
      spot.current.style.transform = `translate3d(${x}px,${y}px,0)`;
    });
  };
  return (
    <article
      className={"card " + tone + (priority ? " priority" : "") + (highlight ? " flash" : "")}
      id={"card-" + card.id}
      data-card={card.id}
      data-tier={card.tier}
      style={{ "--i": Math.min(index, 8) } as CSSProperties}
      onPointerMove={onSpot}
      onPointerLeave={(e) => resetTilt(e.currentTarget)}
    >
      <span ref={spot} className="spot" aria-hidden="true" />
      <span className="holo" aria-hidden="true" />
      {priority && <span className="pri-glint" aria-hidden="true" />}
      <div className="card-top">
        <ScoreBadge card={card} dims={dims} />
        <div className="meta">
          <div className="meta-line">
            <span className="cid">{card.id}</span>
            <span className={"pill tier " + tone}>{labelFor(card.tier)}</span>
            <span className={"pill ver " + (card.verification_status === "已核实" ? "ok" : "warn")}>
              {labelFor(card.verification_status)}
            </span>
          </div>
          <h2 className="title">{card.title}</h2>
        </div>
        <label className="status-wrap">
          <span>{tr("我的标记", "My decision")}</span>
          <StatusSelect id={card.id} value={status} onChange={onStatus} />
        </label>
      </div>

      <div className="glance">
        <div className="g g-gap">
          <div className="g-label">{tr("信息差在哪", "What others may miss")}</div>
          <p>{firstSentence(card.info_gap)}</p>
        </div>
        <div className="g">
          <div className="g-label">{tr("你能怎么切入", "Why this fits you")}</div>
          <p>{firstSentence(fitOf(card))}</p>
        </div>
        <div className="g">
          <div className="g-label">{tr("最小验证一步", "First test")}</div>
          <p>{firstStepShort(card.first_step)}</p>
        </div>
      </div>

      {card.outcome && <OutcomeStrip outcome={card.outcome} />}

      <div className="actions">
        <CopyButtons id={card.id} onCopy={onCopy} />
        <div className="right-group">
          {src && (
            <a className="btn link" href={src} target="_blank" rel="noopener noreferrer">
              {tr("原帖链接", "Source")} ↗
            </a>
          )}
          <button type="button" className="btn primary" aria-expanded={expanded} onClick={() => onToggle(card.id)}>
            {expanded ? tr("收起", "Collapse") : tr("展开详情", "Show details")}
          </button>
        </div>
      </div>

      {marked && (
        <div className="note-row">
          <input
            type="text"
            className="note-input"
            value={reason}
            onChange={(e) => onReason(card.id, e.target.value)}
            placeholder={
              status === "跳过"
                ? tr("为什么跳过？（可选，复制反馈时自动带上）", "Why skip? (optional, included when copying feedback)")
                : tr("补充一句理由（可选，复制反馈时自动带上）", "Optional note (included when copying feedback)")
            }
            aria-label={card.id + tr(" 反馈原因", " feedback reason")}
            data-reason-input={card.id}
          />
        </div>
      )}

      <div className="details-anim" data-open={expanded ? "true" : "false"} aria-hidden={!expanded} inert={!expanded ? true : undefined}>
        <div className="details-clip">
          <div className="details">
            <Details card={card} dims={dims} onCopySummary={onCopySummary} />
          </div>
        </div>
      </div>
    </article>
  );
}

/* ---------------- Table view (TanStack Table) ---------------- */

function TableView({
  cards,
  dims,
  statusOf,
  expanded,
  highlight,
  onStatus,
  onCopy,
  onCopySummary,
  onToggle,
}: {
  cards: Card[];
  dims: Dimension[];
  statusOf: (c: Card) => Status;
  expanded: Record<string, boolean>;
  highlight: string | null;
  onStatus: (id: string, s: Status) => void;
  onCopy: (text: string, origin?: { x: number; y: number }) => void;
  onCopySummary: (card: Card) => void;
  onToggle: (id: string) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "score", desc: true }]);

  const columns = useMemo<ColumnDef<Card>[]>(
    () => [
      {
        id: "score",
        header: tr("评分", "Score"),
        accessorFn: (c) => c.score,
        cell: (info) => <ScoreBadge card={info.row.original} dims={dims} size="sm" />,
      },
      {
        id: "id",
        header: tr("编号", "ID"),
        accessorFn: (c) => c.id,
        cell: (info) => <span className="cid">{info.row.original.id}</span>,
      },
      {
        id: "title",
        header: tr("标题与信息差摘要", "Opportunity"),
        accessorFn: (c) => c.title,
        enableSorting: false,
        cell: (info) => {
          const c = info.row.original;
          return (
            <div className="t-title">
              <div className="t-title-main">{c.title}</div>
              <div className="t-title-sub">{firstSentence(c.info_gap, 80)}</div>
            </div>
          );
        },
      },
      {
        id: "tier",
        header: tr("分级", "Tier"),
        accessorFn: (c) => c.tier,
        cell: (info) => (
          <span className={"pill tier " + scoreTone(info.row.original.score)}>{labelFor(info.row.original.tier)}</span>
        ),
      },
      {
        id: "verification",
        header: tr("核实", "Evidence"),
        accessorFn: (c) => c.verification_status,
        cell: (info) => (
          <span className={"pill ver " + (info.row.original.verification_status === "已核实" ? "ok" : "warn")}>
            {labelFor(info.row.original.verification_status)}
          </span>
        ),
      },
      {
        id: "time",
        header: tr("来源时间", "Posted"),
        accessorFn: (c) => c.source_time_cst,
        cell: (info) => <span className="t-time">{info.row.original.source_time_cst}</span>,
      },
      {
        id: "status",
        header: tr("我的标记", "Decision"),
        accessorFn: (c) => statusOf(c),
        enableSorting: false,
        cell: (info) => <StatusSelect id={info.row.original.id} value={statusOf(info.row.original)} onChange={onStatus} />,
      },
      {
        id: "actions",
        header: tr("操作", "Actions"),
        enableSorting: false,
        cell: (info) => {
          const c = info.row.original;
          const src = safeUrl(c.source_url);
          return (
            <div className="t-actions">
              <button type="button" className="btn xs" onClick={(e) => onCopy(labelFor("深入") + " " + c.id, { x: e.clientX, y: e.clientY })} title={tr("复制：深入 ", "Copy: Explore ") + c.id}>
                {tr("深入", "Explore")}
              </button>
              <button type="button" className="btn xs" onClick={(e) => onCopy(labelFor("采用") + " " + c.id, { x: e.clientX, y: e.clientY })} title={tr("复制：采用 ", "Copy: Adopt ") + c.id}>
                {tr("采用", "Adopt")}
              </button>
              <button type="button" className="btn xs" onClick={(e) => onCopy(labelFor("跳过") + " " + c.id, { x: e.clientX, y: e.clientY })} title={tr("复制：跳过 ", "Copy: Skip ") + c.id}>
                {tr("跳过", "Skip")}
              </button>
              {src && (
                <a className="btn xs link" href={src} target="_blank" rel="noopener noreferrer">
                  {tr("原帖", "Source")} ↗
                </a>
              )}
              <button type="button" className="btn xs primary" onClick={() => onToggle(c.id)}>
                {expanded[c.id] ? tr("收起", "Collapse") : tr("详情", "Details")}
              </button>
            </div>
          );
        },
      },
    ],
    [dims, expanded, onCopy, onStatus, onToggle, statusOf],
  );

  const table = useReactTable({
    data: cards,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="table-wrap" data-view-table>
      <table className="radar-table">
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h) => {
                const sorted = h.column.getIsSorted();
                const canSort = h.column.getCanSort();
                return (
                  <th key={h.id} className={"col-" + h.column.id}>
                    {canSort ? (
                      <button type="button" className="th-sort" onClick={h.column.getToggleSortingHandler()}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        <span className="sort-ind">{sorted === "asc" ? "↑" : sorted === "desc" ? "↓" : "↕"}</span>
                      </button>
                    ) : (
                      flexRender(h.column.columnDef.header, h.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => {
            const c = row.original;
            return [
              <tr
                key={row.id}
                id={"card-" + c.id}
                data-card={c.id}
                className={(highlight === c.id ? "flash " : "") + "row-" + scoreTone(c.score)}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className={"col-" + cell.column.id} data-label={String(cell.column.columnDef.header ?? "")}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>,
              expanded[c.id] ? (
                <tr key={row.id + "-details"} className="detail-row">
                  <td colSpan={row.getVisibleCells().length}>
                    <div className="details-anim" data-open="true">
                      <div className="details-clip">
                        <Details card={c} dims={dims} onCopySummary={onCopySummary} />
                      </div>
                    </div>
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Rubric modal ---------------- */

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="btn xs" onClick={onClose}>
            {tr("关闭", "Close")}
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const litePrompt = english ? enPrompt : zhPrompt;
const chatPrompt = litePrompt.split(/^````(?:markdown)?\s*$/m)[1]?.trim() || litePrompt.trim();
const botPrompt = english
  ? "Clone https://github.com/Mingo-318/info-gap-radar (main) and read SKILL.en.md. Ask me the four setup questions and wait. Use python radar_cli.py init --blank in a new workspace. Verify original sources, then send an English summary and the generated offline dashboard. Keep my workspace private."
  : "请拉取 https://github.com/Mingo-318/info-gap-radar 的 main 分支，先读根目录 SKILL.md。先问我四个配置问题，等我回答后再在新目录执行 python radar_cli.py init --blank 并联网扫描。逐条核验原始来源，不凑数。校验通过后，在聊天里发本期简报，并附上新生成的离线看板。不要公开我的数据。";

function DemoStart() {
  const [prompt, setPrompt] = useState("");
  const [copied, setCopied] = useState(false);

  async function start(text: string) {
    setCopied(false);
    setPrompt(text);
    setCopied(await copyText(text));
  }

  return (
    <>
      <div className="demo-start">
        <button className="btn primary" onClick={() => start(chatPrompt)}>{tr("复制 AI 提示词", "Copy AI prompt")}</button>
        <button className="btn" onClick={() => start(botPrompt)}>{tr("复制 Bot 指令", "Copy bot setup")}</button>
      </div>
      {prompt && createPortal(
        <Modal title={copied ? tr("已复制，去聊天窗口粘贴", "Copied! Paste it in your chat") : tr("请选择并复制下面的内容", "Select and copy the text below")} onClose={() => setPrompt("")}>
          <p>{prompt === chatPrompt
            ? tr("粘贴到能联网搜索的 Grok、ChatGPT 等助手。回答 4 个问题后，助手会按你的条件搜索机会。", "Paste this into Grok, ChatGPT or another assistant with web search. Answer four questions to get your first shortlist.")
            : tr("发给能读取 GitHub、运行 Python 的助手。它会在你的工作区生成可保存的看板。", "Send this to an agent with GitHub access and Python. It will create a dashboard in your workspace.")}</p>
          <textarea aria-label={tr("启动提示词", "Starter prompt")} readOnly value={prompt} onFocus={e => e.currentTarget.select()} />
          <div className="modal-actions">
            <button className="btn primary" onClick={() => start(prompt)}>{copied ? tr("已复制 · 再次复制", "Copied · Copy again") : tr("再次复制", "Copy again")}</button>
            <a className="btn link" href="https://github.com/Mingo-318/info-gap-radar" target="_blank" rel="noreferrer">{tr("查看 GitHub 项目", "View on GitHub")} ↗</a>
          </div>
        </Modal>, document.body
      )}
    </>
  );
}

/* ---------------- App ---------------- */

export default function App() {
  const raw = window.__RADAR_DATA__;
  const data = english && raw?.demoEn ? raw.demoEn : raw;
  const cards = useMemo(() => (data?.cards || []).slice(), [data]);
  const policy = data?.policy || {};
  const state = data?.state || {};
  const dims: Dimension[] = policy.rubric?.dimensions || [
    { name: "变现路径清晰度", max: 30 },
    { name: "与现有能力匹配度", max: 20 },
    { name: "信息差新鲜度与窗口期", max: 20 },
    { name: "启动与验证难度（兼职友好）", max: 15 },
    { name: "合规与持续性", max: 15 },
  ];

  const demo = state.example === true && policy.example === true;
  const runs = state.runs || [];
  const run = runs[runs.length - 1] || {};
  const reportDates = useMemo(() => Array.from(new Set(cards.map(c => c.report_date))).sort().reverse(), [cards]);
  const reportDate = run.report_date || reportDates[0] || "";
  const [period, setPeriod] = useState(reportDate);
  const [marks, setMarks] = useState<Marks>(() => readJSON<Marks>(STATUS_KEY, {}));
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = readJSON<string | null>(THEME_KEY, null);
    if (saved === "dark" || saved === "light") return saved;
    return "dark";
  });
  const reducedMotion = usePrefersReducedMotion();
  const [fx, setFx] = useState<boolean>(() => readJSON<boolean | null>(FX_KEY, null) !== false);
  const fxOn = fx && !reducedMotion;
  const [view, setView] = useState<View>(() => {
    const v = readJSON<string>(VIEW_KEY, "card");
    return v === "table" || v === "graph" ? v : "card";
  });
  const [graphFocus, setGraphFocus] = useState<{ id: string | null; nonce: number }>({ id: null, nonce: 0 });
  const graph: GraphData = useMemo(() => {
    const g = data?.graph;
    return { nodes: g?.nodes || [], edges: g?.edges || [] };
  }, [data]);
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState("全部");
  const [statusFilter, setStatusFilter] = useState("全部");
  const [sort, setSort] = useState<"score" | "new">("score");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rubricOpen, setRubricOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const headerRef = useRef<HTMLElement | null>(null);
  const batchRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const marksRef = useRef<Marks>(marks);
  marksRef.current = marks;
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const update = () => document.documentElement.style.setProperty("--header-h", el.offsetHeight + "px");
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    writeJSON(THEME_KEY, theme);
  }, [theme]);
  useEffect(() => {
    writeJSON(VIEW_KEY, view);
  }, [view]);
  useEffect(() => {
    document.documentElement.setAttribute("data-fx", fxOn ? "on" : "off");
    writeJSON(FX_KEY, fx);
  }, [fx, fxOn]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
        e.preventDefault();
        if (view !== "graph" && searchRef.current && searchRef.current.offsetParent !== null) {
          searchRef.current.focus();
          searchRef.current.select();
        } else {
          setPaletteOpen(true);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  const statusOf = useCallback(
    (c: Card): Status => {
      const m = marks[c.id];
      if (m && m.original === c.status && m.source === c.source_url && isStatus(m.status)) return m.status;
      return isStatus(c.status) ? c.status : "未确认";
    },
    [marks],
  );

  const onStatus = useCallback((id: string, s: Status) => {
    const card = cards.find(c => c.id === id);
    if (!card) return;
    const snapshot = marksRef.current;
    setMarks((prev) => {
      const next = { ...prev };
      if (s === "未确认" || s === card.status) delete next[id];
      else next[id] = { status: s, original: card.status, source: card.source_url, reason: prev[id]?.reason || "" };
      writeJSON(STATUS_KEY, next);
      return next;
    });
    const undo = () => {
      setMarks(snapshot);
      writeJSON(STATUS_KEY, snapshot);
      toast(id + tr(" 已撤销修改", " change undone"));
    };
    if (s === "未确认" || s === card.status) {
      toast(id + tr(" 已恢复文件中的状态", " restored to its saved status"), {
        action: { label: tr("撤销", "Undo"), onClick: undo },
      });
      return;
    }
    shock(id, s);
    toast.success(id + tr(" 已标记为「", " marked as ") + labelFor(s) + tr("」", ""), {
      description: tr("复制反馈发给助手后，才能写入工作区", "Copy feedback to your assistant to save it."),
      action: { label: tr("撤销", "Undo"), onClick: undo },
    });
  }, [cards]);

  const onReason = useCallback((id: string, reason: string) => {
    setMarks((prev) => {
      const cur = prev[id];
      if (!cur) return prev;
      const next = { ...prev, [id]: { ...cur, reason } };
      writeJSON(STATUS_KEY, next);
      return next;
    });
  }, []);

  const statusById = useCallback(
    (cardId: string): Status | undefined => {
      const c = cards.find((item) => item.id === cardId);
      return c ? statusOf(c) : undefined;
    },
    [cards, statusOf],
  );

  const onCopy = useCallback((text: string, origin?: { x: number; y: number }) => {
    const m = /^(深入|采用|跳过|Explore|Adopt|Skip)\s+(\S+)/.exec(text);
    if (m) shock(m[2], STATUSES.find(s => labelFor(s) === m[1]) || m[1], origin && (origin.x || origin.y) ? origin : undefined);
    copyText(text).then((ok) => {
      if (ok) toast.success(tr("已复制：", "Copied: ") + text);
      else toast.error(tr("复制失败，请手动复制：", "Copy manually: ") + text);
    });
  }, []);

  const onCopySummary = useCallback((card: Card) => {
    const md = cardToMarkdown(card, dims);
    copyText(md).then((ok) => {
      if (ok) toast.success(tr("已复制卡片 Markdown 摘要：", "Copied Markdown summary: ") + card.id);
      else toast.error(tr("复制失败，请手动复制", "Copy failed"));
    });
  }, [dims]);

  const onToggle = useCallback((id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const switchView = useCallback((v: View, notify = true) => {
    setView(v);
    if (notify) toast(tr("已切换到", "Showing ") + (v === "card" ? tr("卡片速览", "cards") : v === "table" ? tr("紧凑表格", "table") : tr("知识图谱", "graph")) + tr("视图", ""));
  }, []);
  const focusGraphNode = useCallback((id: string) => {
    setView("graph");
    setPaletteOpen(false);
    setGraphFocus((f) => ({ id, nonce: f.nonce + 1 }));
  }, []);
  const openCardFromGraph = useCallback(
    (cardId: string) => {
      setView("card");
      setQuery("");
      setPeriod("");
      setTier("全部");
      setStatusFilter("全部");
      setHighlight(cardId);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setHighlight(null), 2200);
      window.setTimeout(() => {
        const el = document.getElementById("card-" + cardId);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 120);
    },
    [],
  );

  const feedbackText = useMemo(() => {
    const order: Status[] = ["深入", "采用", "保留", "跳过"];
    const parts: string[] = [];
    const sorted = cards.filter(c => statusOf(c) !== c.status).sort((a, b) => a.id.localeCompare(b.id));
    for (const st of order) {
      for (const c of sorted) {
        if (statusOf(c) === st) {
          const reason = (marks[c.id]?.reason || "").replace(/[；;\r\n]+/g, tr("，", ", ")).trim();
          parts.push(labelFor(st) + " " + c.id + (reason ? tr("：", ": ") + reason : ""));
        }
      }
    }
    return parts.join(tr("；", "; "));
  }, [cards, statusOf, marks]);

  useEffect(() => {
    const el = batchRef.current;
    if (!el) {
      document.documentElement.style.setProperty("--batch-h", "0px");
      return;
    }
    const update = () => document.documentElement.style.setProperty("--batch-h", Math.ceil(el.getBoundingClientRect().height + 18) + "px");
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [feedbackText]);

  const copyFeedback = useCallback(() => {
    if (!feedbackText) {
      toast(tr("没有待同步的反馈", "No pending feedback"));
      return;
    }
    copyText(feedbackText).then((ok) => {
      if (ok) toast.success(tr("已复制待同步反馈", "Feedback copied"), { description: feedbackText });
      else toast.error(tr("复制失败，请手动复制：", "Copy manually: ") + feedbackText);
    });
  }, [feedbackText]);

  const clearMarks = useCallback(() => {
    const snapshot = marksRef.current;
    setMarks({});
    writeJSON(STATUS_KEY, {});
    toast(tr("已清除本地标记，恢复文件中的状态", "Local changes cleared. Saved decisions restored."), {
      action: {
        label: tr("撤销", "Undo"),
        onClick: () => {
          setMarks(snapshot);
          writeJSON(STATUS_KEY, snapshot);
          toast(tr("已恢复本地标记", "Local changes restored"));
        },
      },
    });
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = cards.filter((c) => {
      if (period && c.report_date !== period) return false;
      if (tier !== "全部" && c.tier !== tier) return false;
      if (statusFilter !== "全部" && statusOf(c) !== statusFilter) return false;
      if (q) {
        const blob = [c.id, c.title, c.info_gap, fitOf(c), c.opportunity, c.first_step, c.source_author, c.source_handle, c.tier]
          .join(" ")
          .toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
    if (view === "card") {
      list.sort((a, b) => {
        if (sort === "new") return b.source_time_cst.localeCompare(a.source_time_cst) || b.score - a.score;
        return b.score - a.score || a.id.localeCompare(b.id);
      });
    }
    return list;
  }, [cards, period, tier, statusFilter, query, sort, statusOf, view]);

  const jumpTo = useCallback(
    (id: string) => {
      setQuery("");
      setPeriod("");
      setTier("全部");
      setStatusFilter("全部");
      setPaletteOpen(false);
      setHighlight(id);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setHighlight(null), 1800);
      window.setTimeout(() => {
        const el = document.getElementById("card-" + id);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 60);
    },
    [],
  );

  const current = useMemo(() => cards.filter(c => c.report_date === reportDate), [cards, reportDate]);
  const verified = run.verified_posts_in_window ?? run.verified_posts_checked;
  const nPriority = current.filter(c => c.tier === "优先提案").length;
  const nDiscussion = current.filter(c => c.tier === "讨论候选").length;
  const windowText = state.window_start_cst && state.window_end_cst
    ? state.window_start_cst + tr(" 至 ", " to ") + state.window_end_cst + tr("（北京时间）", " (UTC+8)")
    : tr("尚未记录扫描窗口", "No scan yet");

  const reviewStats = useMemo(() => {
    const active: Card[] = [];
    const positive: Card[] = [];
    const skipped: Card[] = [];
    const tracked: Card[] = [];
    let wonCount = 0;
    const skipReasons = new Map<string, number>();

    for (const c of cards) {
      const st = statusOf(c);
      if (st === "采用" || st === "深入") {
        active.push(c);
        positive.push(c);
      } else if (st === "跳过") {
        skipped.push(c);
      }
      if (c.outcome) {
        tracked.push(c);
        if (c.outcome.stage === "已成交") wonCount += 1;
      }
    }
    active.sort((a, b) => (statusOf(a) === "采用" ? 0 : 1) - (statusOf(b) === "采用" ? 0 : 1) || b.score - a.score);
    const stageOrder: Record<string, number> = { 已成交: 0, 验证中: 1, 暂停: 2, 已放弃: 3 };
    tracked.sort((a, b) => (stageOrder[a.outcome?.stage || ""] ?? 9) - (stageOrder[b.outcome?.stage || ""] ?? 9) || b.score - a.score);

    const savedLog: FeedbackEntry[] = Array.isArray(state.feedback_log) ? state.feedback_log : [];
    for (const entry of savedLog) {
      if (entry.action === "跳过") {
        const key = (entry.reason || "").trim() || tr("未填写", "No reason given");
        skipReasons.set(key, (skipReasons.get(key) || 0) + 1);
      }
    }
    for (const c of cards) {
      const m = marks[c.id];
      if (m && m.original === c.status && m.source === c.source_url && m.status === "跳过" && m.status !== c.status) {
        const key = (m.reason || "").trim() || tr("未填写", "No reason given");
        skipReasons.set(key, (skipReasons.get(key) || 0) + 1);
      }
    }
    const topSkipReasons = Array.from(skipReasons.entries()).sort((a, b) => b[1] - a[1]).slice(0, 5);

    const posAvg = positive.length ? positive.reduce((s, c) => s + c.score, 0) / positive.length : null;
    const skipAvg = skipped.length ? skipped.reduce((s, c) => s + c.score, 0) / skipped.length : null;

    let bestDim: { name: string; max: number; posMean: number; skipMean: number } | null = null;
    if (positive.length && skipped.length) {
      let bestGap = 0.08;
      for (const d of dims) {
        if (!d.max) continue;
        const pVals = positive.map((c) => c.score_breakdown?.[d.name]).filter((v): v is number => typeof v === "number");
        const sVals = skipped.map((c) => c.score_breakdown?.[d.name]).filter((v): v is number => typeof v === "number");
        if (pVals.length && sVals.length) {
          const pm = pVals.reduce((a, b) => a + b, 0) / pVals.length;
          const sm = sVals.reduce((a, b) => a + b, 0) / sVals.length;
          const gap = (pm - sm) / d.max;
          if (gap >= bestGap) {
            bestGap = gap;
            bestDim = { name: d.name, max: d.max, posMean: pm, skipMean: sm };
          }
        }
      }
    }

    const totalHours = tracked.reduce((s, c) => s + Number(c.outcome?.hours || 0), 0);
    const byCur = new Map<string, { cost: number; rev: number }>();
    for (const c of tracked) {
      const cur = (c.outcome?.currency || "CNY").toUpperCase();
      const acc = byCur.get(cur) || { cost: 0, rev: 0 };
      acc.cost += Number(c.outcome?.cost || 0);
      acc.rev += Number(c.outcome?.revenue || 0);
      byCur.set(cur, acc);
    }

    return {
      active,
      positive,
      skipped,
      tracked,
      wonCount,
      topSkipReasons,
      posAvg,
      skipAvg,
      bestDim,
      totalHours,
      currencies: Array.from(byCur.entries()).sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [cards, statusOf, state.feedback_log, marks, dims]);

  const copyReviewMarkdown = useCallback(() => {
    const lines = [
      `## ${tr("信息差雷达 · 机会库复盘", "Info Gap Radar · Portfolio Review")}`,
      `- ${tr("累计机会", "Total cards")}: ${cards.length} · ${tr("待跟进", "Active")}: ${reviewStats.active.length} · ${tr("已成交", "Won")}: ${reviewStats.wonCount} · ${tr("已跳过", "Skipped")}: ${reviewStats.skipped.length}`,
    ];
    if (reviewStats.posAvg !== null && reviewStats.skipAvg !== null) {
      lines.push(
        `- ${tr("评分校准", "Score calibration")}: ${tr("深入/采用均分", "Explore/Adopt avg")} ${reviewStats.posAvg.toFixed(1)} vs ${tr("跳过均分", "Skip avg")} ${reviewStats.skipAvg.toFixed(1)}`,
      );
    }
    if (reviewStats.bestDim) {
      const b = reviewStats.bestDim;
      lines.push(
        `- ${tr("偏好信号", "Preference signal")}: ${labelFor(b.name)} (${b.posMean.toFixed(1)}/${b.max} vs ${b.skipMean.toFixed(1)}/${b.max})`,
      );
    }
    for (const [cur, { cost, rev }] of reviewStats.currencies) {
      const net = rev - cost;
      lines.push(
        `- ${tr("实战收益", "ROI")} (${cur}): ${reviewStats.totalHours.toFixed(1)}h · ${tr("成本", "cost")} ${fmtMoney(cost, cur)} · ${tr("收入", "rev")} ${fmtMoney(rev, cur)} · ${tr("净收益", "net")} ${fmtMoney(net, cur)}`,
      );
    }
    for (const [r, n] of reviewStats.topSkipReasons) {
      lines.push(`- ${tr("跳过原因", "Skip reason")}: ${r} (${n})`);
    }
    copyText(lines.join("\n")).then((ok) => {
      if (ok) toast.success(tr("已复制复盘摘要", "Review summary copied"));
      else toast.error(tr("复制失败", "Copy failed"));
    });
  }, [cards.length, reviewStats]);

  const allExpanded = visible.length > 0 && visible.every((c) => expanded[c.id]);

  useEffect(() => {
    if (!fxOn || typeof IntersectionObserver === "undefined") return;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(".card, .radar-table tbody tr[data-card]"));
    const vh = window.innerHeight;
    const pending: HTMLElement[] = [];
    for (const n of nodes) {
      if (n.dataset.revealed === "1") continue;
      const r = n.getBoundingClientRect();
      if (r.top < vh * 0.92) {
        n.dataset.revealed = "1";
        continue; // first screen: visible immediately, entrance handled by CSS stagger
      }
      n.classList.add("reveal-wait");
      pending.push(n);
    }
    if (!pending.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const el = en.target as HTMLElement;
          el.classList.remove("reveal-wait");
          el.classList.add("reveal-in");
          el.dataset.revealed = "1";
          io.unobserve(el);
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.05 },
    );
    pending.forEach((n) => io.observe(n));
    // Safety net: reveal anything at or above the viewport (covers instant jumps where IO can miss).
    let raf = 0;
    const sweep = () => {
      raf = 0;
      const limit = window.innerHeight * 0.98;
      for (const el of pending) {
        if (el.dataset.revealed === "1") continue;
        const r = el.getBoundingClientRect();
        if (r.top < limit && r.bottom > 0) {
          el.classList.remove("reveal-wait");
          el.classList.add("reveal-in");
          el.dataset.revealed = "1";
          io.unobserve(el);
        } else if (r.bottom <= 0) {
          el.classList.remove("reveal-wait");
          el.dataset.revealed = "1";
          io.unobserve(el);
        }
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(sweep);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
      pending.forEach((n) => n.classList.remove("reveal-wait"));
    };
  }, [fxOn, view, visible]);

  if (!data) {
    return (
      <main className="wrap">
        <h1>{tr("每日信息差雷达", "Info Gap Radar")}</h1>
        <p>{tr("没有读到数据。请先运行 python radar_cli.py render 生成 radar.html。", "Run python radar_cli.py render to generate radar.html.")}</p>
      </main>
    );
  }

  return (
    <>
      <Backdrop active={fxOn} dark={theme === "dark"} />
      <header className="top" ref={headerRef}>
        <div className="top-in">
          <div className="brand">
            <h1>
              <span className="live" aria-hidden="true"><span className="live-core" /></span>
              {tr("每日信息差雷达", "Info Gap Radar")}
              <button type="button" className="language" lang={english ? "zh-CN" : "en"} onClick={switchLanguage}>
                {english ? "中文" : "English"}
              </button>
              <span className="live-label">{demo ? tr("示例", "Demo") : tr("离线", "Offline")}</span>
            </h1>
            <div className="win">
              {windowText}
            </div>
          </div>
          <div className="kpis" data-kpis>
            <span className="kpi">
              <b>
                {verified ?? "—"}
              </b>
              {tr("核实原帖", "Checked")}
            </span>
            <span className="kpi">
              <b>
                <NumberFlow value={current.length} />
              </b>
              {tr("本期入围", "Shortlisted")}
            </span>
            <span className="kpi hi">
              <b>
                <NumberFlow value={nPriority} />
              </b>
              {tr("优先提案", "Priority")}
            </span>
            <span className="kpi mid">
              <b>
                <NumberFlow value={nDiscussion} />
              </b>
              {tr("讨论候选", "Consider")}
            </span>
          </div>
          <div className="top-actions">
            <button type="button" className="icon-btn kbd-btn" onClick={() => setPaletteOpen(true)} data-open-palette>
              {tr("搜索", "Search")} <kbd>⌘K</kbd>
            </button>
            <Seg
              className="view-seg"
              dataAttr="view"
              label={tr("视图", "View")}
              value={view}
              onChange={(v) => switchView(v as View)}
              options={[
                { value: "card", label: tr("卡片", "Cards") },
                { value: "table", label: tr("表格", "Table") },
                { value: "graph", label: tr("图谱", "Graph") },
              ]}
            />
            <button type="button" className="icon-btn" onClick={() => setRubricOpen(true)}>
              {tr("评分标准", "Scoring")}<span className="hide-xs"> {policy.version || "v1"}</span>
            </button>
            <button type="button" className="icon-btn review-btn" onClick={() => setReviewOpen(true)} data-open-review>
              {tr("复盘", "Review")}
              {(reviewStats.active.length > 0 || reviewStats.tracked.length > 0) && (
                <span className="review-dot" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className={"icon-btn fx-btn" + (fxOn ? " on" : "")}
              onClick={() => setFx((v) => !v)}
              data-fx-toggle
              aria-pressed={fxOn}
              aria-label={tr("动效", "Effects")}
              title={reducedMotion ? tr("系统已开启「减少动态效果」，动效已停用", "Reduced motion enabled") : fx ? tr("切换到简洁模式", "Disable effects") : tr("开启炫酷动效", "Enable effects")}
            >
              <span className="fx-ico" aria-hidden="true">{fxOn ? "✦" : "○"}</span>
              {fxOn ? tr("炫酷动效", "Effects on") : tr("简洁模式", "Effects off")}
            </button>
            <button
              type="button"
              className="icon-btn theme-btn"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              data-theme-toggle
              aria-label={theme === "dark" ? tr("切换到浅色模式", "Use light mode") : tr("切换到深色模式", "Use dark mode")}
              title={theme === "dark" ? tr("切换到浅色模式", "Use light mode") : tr("切换到深色模式", "Use dark mode")}
            >
              <span className="theme-ico" aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
              {theme === "dark" ? tr("浅色", "Light") : tr("深色", "Dark")}
            </button>
          </div>
        </div>
      </header>

      <main className="wrap">
        <section className={demo ? "hero demo-hero" : "hero"} data-hero>
          <RadarScope cards={current} active={fxOn} />
          <div className="hero-text">
            {demo ? (
              <>
                <div className="hero-kicker">{tr("示例看板", "Demo")} · {current.length}{tr(" 张机会卡", " opportunities")}</div>
                <div className="hero-title">{tr("哪些机会值得你花时间？", "Which ideas are worth testing?")}</div>
                <p>{tr("先看下面的示例，或让联网 AI 按你的技能和预算找机会。", "Explore sample cards or ask an AI to find leads that fit your skills and budget.")}</p>
              </>
            ) : (
              <>
                <div className="hero-kicker"><span className="hero-dot" />{tr("最近一期", "Latest report")} · {reportDate || tr("尚未扫描", "No scan yet")}</div>
                <div className="hero-title">{tr("本期新增", "Shortlisted")} <b>{current.length}</b>{tr(" 条机会", " opportunities")}</div>
                <div className="hero-sub">
                  <span className="hero-chip pri"><i />{tr("优先提案", "Priority")} {nPriority}</span>
                  <span className="hero-chip"><i />{tr("讨论候选", "Consider")} {nDiscussion}</span>
                  <span className="hero-chip dim">{tr("核实原帖", "Checked")} {verified ?? "—"}</span>
                </div>
                <div className="hero-note">{cards.length ? tr("累计 ", "Total: ") + cards.length + tr(" 张卡片。标记后复制反馈发给助手，下次扫描可参考你的决定。", " cards. Copy decisions to your assistant to guide the next scan.") : tr("请先告诉助手你的技能、时间、预算和目标，再发起首次扫描。", "Tell your assistant about your skills, time, budget and goals before scanning.")}</div>
              </>
            )}
          </div>
          {demo && <DemoStart />}
        </section>
        {view !== "graph" && (
          <>
            <button type="button" className="icon-btn filter-toggle" aria-expanded={filtersOpen} aria-controls="radar-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
              {filtersOpen ? tr("收起筛选", "Hide filters") : tr("搜索与筛选", "Search & filter")} · {period || tr("全部日期", "All dates")} · {visible.length}/{cards.length}
            </button>
            <div id="radar-filters" className="filters" data-open={filtersOpen}>
              {reportDate && (
                <select className="sort" aria-label={tr("报告日期", "Report date")} value={period} onChange={e => setPeriod(e.target.value)}>
                  <option value={reportDate}>{tr("本期", "Latest")} · {reportDate}</option>
                  <option value="">{tr("全部日期", "All dates")}</option>
                  {reportDates.filter(d => d !== reportDate).map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
              <input
                ref={searchRef}
                className="search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    if (query) setQuery("");
                    e.currentTarget.blur();
                  }
                }}
                placeholder={tr("搜索标题、编号或关键词（/）", "Search title, ID or keyword (/)")}
                aria-label={tr("搜索", "Search")}
              />
              <Seg
                label={tr("分级", "Tier")}
                prefix={tr("分级", "Tier")}
                dataAttr="tier"
                value={tier}
                onChange={setTier}
                options={["全部", "优先提案", "讨论候选"].map((v) => ({ value: v, label: labelFor(v) }))}
              />
              <Seg
                label={tr("状态", "Decision")}
                prefix={tr("状态", "Decision")}
                dataAttr="status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={["全部", ...STATUSES].map((v) => ({ value: v, label: labelFor(v) }))}
              />
            </div>
          </>
        )}

        {view !== "graph" && (
          <div className="results-bar" data-open={filtersOpen}>
            <p className="count" data-count>
              {tr("显示", "Showing")} <NumberFlow value={visible.length} /> / {cards.length}{tr(" 张", " cards")}
              {view === "table" && <span className="count-hint"> · {tr("点击表头可按评分、编号、分级、核实或时间排序", "Select a column to sort")}</span>}
            </p>
            <div className="results-actions">
              {view === "card" && (
                <select className="sort" value={sort} onChange={(e) => setSort(e.target.value as "score" | "new")} aria-label={tr("排序", "Sort")}>
                  <option value="score">{tr("评分最高", "Top score")}</option>
                  <option value="new">{tr("最新", "Newest")}</option>
                </select>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  const next = !allExpanded;
                  setExpanded((prev) => {
                    const n = { ...prev };
                    for (const c of visible) n[c.id] = next;
                    return n;
                  });
                }}
              >
                {allExpanded ? tr("全部收起", "Collapse all") : tr("全部展开", "Expand all")}
              </button>
            </div>
          </div>
        )}

        {view === "graph" && (
          <GraphView
            graph={graph}
            focusId={graphFocus.id}
            focusNonce={graphFocus.nonce}
            dark={theme === "dark"}
            fxOn={fxOn}
            cardStatus={statusById}
            onOpenCard={openCardFromGraph}
          />
        )}

        {view !== "graph" && visible.length === 0 && (
          <div className="empty">
            <p>
              {!cards.length
                ? tr("还没有机会卡。", "No cards yet.")
                : period === reportDate && !current.length
                  ? tr("本期无新增。可以查看历史机会。", "No new cards in the latest report.")
                  : tr("没有符合当前筛选的卡片。", "No cards match your filters.")}
            </p>
            {cards.length > 0 && (
              <div className="empty-actions">
                {period === reportDate && !current.length ? (
                  <button type="button" className="btn primary" onClick={() => setPeriod("")}>
                    {tr("查看全部历史日期", "Show all dates")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setQuery("");
                      setTier("全部");
                      setStatusFilter("全部");
                      if (period && !current.length) setPeriod("");
                    }}
                  >
                    {tr("重置筛选", "Reset filters")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {view === "graph" ? null : view === "card"
          ? <div className="card-list">
            {visible.map((c, i) => {
              const st = statusOf(c);
              return (
                <CardItem
                  key={c.id}
                  index={i}
                  card={c}
                  dims={dims}
                  status={st}
                  marked={st !== c.status}
                  reason={marks[c.id]?.reason || ""}
                  expanded={!!expanded[c.id]}
                  highlight={highlight === c.id}
                  onStatus={onStatus}
                  onReason={onReason}
                  onCopy={onCopy}
                  onCopySummary={onCopySummary}
                  onToggle={onToggle}
                />
              );
            })}
            </div>
          : visible.length > 0 && (
              <TableView
                cards={visible}
                dims={dims}
                statusOf={statusOf}
                expanded={expanded}
                highlight={highlight}
                onStatus={onStatus}
                onCopy={onCopy}
                onCopySummary={onCopySummary}
                onToggle={onToggle}
              />
            )}
      </main>

      {feedbackText && (
        <div className="batch" role="status" data-batch ref={batchRef}>
          <span className="sum">{feedbackText}</span>
          <button type="button" onClick={copyFeedback}>
            {tr("复制反馈给助手", "Copy feedback")}
          </button>
          <button type="button" className="ghost" onClick={clearMarks}>
            {tr("清除", "Clear")}
          </button>
        </div>
      )}

      {reviewOpen && (
        <Modal title={tr("个人机会库 · 复盘与收益", "Opportunity Library · Review & ROI")} onClose={() => setReviewOpen(false)}>
          <div className="rev-kpis">
            <div className="rev-kpi">
              <b>{cards.length}</b>
              <span>{tr("累计机会", "Total")}</span>
            </div>
            <div className="rev-kpi hi">
              <b>{reviewStats.active.length}</b>
              <span>{tr("待跟进", "Active")}</span>
            </div>
            <div className="rev-kpi won">
              <b>{reviewStats.wonCount}</b>
              <span>{tr("已成交", "Won")}</span>
            </div>
            <div className="rev-kpi">
              <b>{reviewStats.skipped.length}</b>
              <span>{tr("已跳过", "Skipped")}</span>
            </div>
          </div>

          {reviewStats.posAvg !== null && reviewStats.skipAvg !== null && (
            <div className="rev-callout">
              <div>
                <b>{tr("评分校准：", "Score calibration: ")}</b>
                {tr("深入/采用均分 ", "Explore/Adopt avg ")}<b>{reviewStats.posAvg.toFixed(1)}</b>
                {" vs "}
                {tr("跳过均分 ", "Skip avg ")}<b>{reviewStats.skipAvg.toFixed(1)}</b>
              </div>
              {reviewStats.bestDim && (
                <div className="muted">
                  {tr("偏好信号：你更看重「", "Preference signal: you favor \"")}
                  {labelFor(reviewStats.bestDim.name)}
                  {tr("」（", "\" (")}
                  {reviewStats.bestDim.posMean.toFixed(1)}/{reviewStats.bestDim.max} vs {reviewStats.bestDim.skipMean.toFixed(1)}/{reviewStats.bestDim.max}
                  {tr("）", ")")}
                </div>
              )}
            </div>
          )}

          <div className="rev-section">
            <h3>{tr("实战投入与真实收益", "Execution & Real ROI")}</h3>
            {reviewStats.tracked.length > 0 ? (
              <>
                <div className="rev-roi-totals">
                  {reviewStats.currencies.map(([cur, { cost, rev }]) => {
                    const net = rev - cost;
                    const hourly = reviewStats.currencies.length === 1 && reviewStats.totalHours > 0 && rev > 0
                      ? fmtMoney(net / reviewStats.totalHours, cur) + tr("/小时", "/h")
                      : "";
                    return (
                      <div key={cur} className="rev-roi-line">
                        <span>{reviewStats.totalHours.toFixed(1)}h</span>
                        <span>{tr("成本", "Cost")} {fmtMoney(cost, cur)}</span>
                        <span>{tr("收入", "Revenue")} {fmtMoney(rev, cur)}</span>
                        <span className={net >= 0 ? "outcome-net pos" : "outcome-net neg"}>
                          {tr("净收益", "Net")} {net > 0 ? "+" : ""}{fmtMoney(net, cur)}
                          {hourly ? ` (${hourly})` : ""}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <ul className="rev-list">
                  {reviewStats.tracked.map((c) => {
                    const o = c.outcome!;
                    const cur = o.currency || "CNY";
                    return (
                      <li key={"out-" + c.id}>
                        <button
                          type="button"
                          className="rev-jump"
                          onClick={() => {
                            setReviewOpen(false);
                            setView("card");
                            jumpTo(c.id);
                          }}
                        >
                          <span className={"rev-tag " + outcomeTone(o.stage)}>{labelFor(o.stage)}</span>
                          <span className="cid">{c.id}</span>
                          <span className="rev-title">{c.title}</span>
                          <span className="rev-meta">
                            {Number(o.hours || 0).toFixed(1)}h · {fmtMoney(Number(o.revenue || 0), cur)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <p className="muted rev-hint">
                {tr(
                  "尚未记录实战进展。开始验证某张卡片后，运行：",
                  "No execution results logged yet. Track time, cost and revenue with:",
                )}{" "}
                <code>python radar_cli.py outcome --card {cards[0]?.id || "IG-001"} --stage {tr("验证中", "testing")} --hours 2</code>
              </p>
            )}
          </div>

          {reviewStats.active.length > 0 && (
            <div className="rev-section">
              <h3>{tr("待跟进机会", "Active pipeline")} ({reviewStats.active.length})</h3>
              <ul className="rev-list">
                {reviewStats.active.slice(0, 8).map((c) => (
                  <li key={"act-" + c.id}>
                    <button
                      type="button"
                      className="rev-jump"
                      onClick={() => {
                        setReviewOpen(false);
                        setView("card");
                        jumpTo(c.id);
                      }}
                    >
                      <span className="rev-tag hi">{labelFor(statusOf(c))}</span>
                      <span className="cid">{c.id}</span>
                      <span className="rev-title">{c.title}</span>
                      <span className="rev-meta">{c.score}{tr(" 分", " pts")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {reviewStats.topSkipReasons.length > 0 && (
            <div className="rev-section">
              <h3>{tr("高频跳过原因", "Top skip reasons")}</h3>
              <ul className="rev-reasons">
                {reviewStats.topSkipReasons.map(([r, n]) => (
                  <li key={r}>
                    <span>{r}</span>
                    <b>{n}{tr(" 次", "×")}</b>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="modal-actions rev-foot">
            <button type="button" className="btn primary" onClick={copyReviewMarkdown} data-copy-review>
              {tr("复制复盘摘要", "Copy review summary")}
            </button>
            <button type="button" className="btn" onClick={() => setReviewOpen(false)}>
              {tr("关闭", "Close")}
            </button>
          </div>
        </Modal>
      )}

      {rubricOpen && (
        <Modal title={tr("评分标准 ", "Scoring ") + (policy.version || "v1")} onClose={() => setRubricOpen(false)}>
          {policy.goal && <p>{policy.goal}</p>}
          <table className="rubric">
            <thead>
              <tr>
                <th>{tr("评分项", "Dimension")}</th>
                <th>{tr("满分", "Maximum")}</th>
              </tr>
            </thead>
            <tbody>
              {dims.map((d) => (
                <tr key={d.name}>
                  <td>{labelFor(d.name)}</td>
                  <td>{d.max}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <b>{tr("硬性上限", "Scoring caps")}</b>
          <ul>
            {(policy.rubric?.hard_caps || []).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p>
            <b>{tr("分级：", "Tiers: ")}</b>
            {Object.entries(policy.rubric?.tiers || {})
              .map(([k, v]) => v + tr(" 为", " ") + labelFor(k))
              .join(tr("；", "; "))}
            {tr("。每天最多", ". Daily limit: ")} {policy.daily_limit ?? 5}{tr(" 张，不凑数。", " cards. Fewer is fine.")}
          </p>
          <p>
            <b>{tr("合规红线：", "Exclusions: ")}</b>
            {(policy.red_lines || []).join(tr("、", ", "))}{tr("。", ".")}
          </p>
        </Modal>
      )}

      <Command.Dialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label={tr("搜索与命令", "Search and commands")}
        overlayClassName="cmdk-overlay"
        contentClassName="cmdk-dialog"
      >
        <Command.Input placeholder={tr("搜索卡片编号、标题、关键词，或输入命令…", "Find a card or command…")} autoFocus />
        <Command.List>
          <Command.Empty>{tr("没有匹配的卡片或命令。", "No matching cards or commands.")}</Command.Empty>
          {graph.nodes.length > 0 && (
            <Command.Group heading={tr("知识图谱节点", "Graph nodes")}>
              {graph.nodes.map((n) => (
                <Command.Item
                  key={"g-" + n.id}
                  value={["图谱", n.id, n.label, n.short || "", n.summary || "", n.cardId || "", TYPE_META[n.type]?.label || "", ...(n.points || [])].join(" ")}
                  onSelect={() => focusGraphNode(n.id)}
                >
                  <span className={"cmd-node t-" + n.type} aria-hidden="true" />
                  <span className="cmd-id">{TYPE_META[n.type]?.label || n.type}</span>
                  <span className="cmd-title">{n.label}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
          <Command.Group heading={tr("卡片", "Cards")}>
            {cards.map((c) => (
              <Command.Item
                key={c.id}
                value={[c.id, c.title, c.info_gap, c.tier].join(" ")}
                onSelect={() => jumpTo(c.id)}
              >
                <span className={"cmd-score " + scoreTone(c.score)}>{c.score}</span>
                <span className="cmd-id">{c.id}</span>
                <span className="cmd-title">{c.title}</span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading={tr("视图与外观", "View and appearance")}>
            <Command.Item value="切换到卡片视图 card" onSelect={() => { switchView("card"); setPaletteOpen(false); }}>
              {tr("切换到卡片速览视图", "Show cards")}
            </Command.Item>
            <Command.Item value="切换到表格视图 table" onSelect={() => { switchView("table"); setPaletteOpen(false); }}>
              {tr("切换到紧凑表格视图", "Show table")}
            </Command.Item>
            <Command.Item value="切换到知识图谱视图 graph" onSelect={() => { switchView("graph"); setPaletteOpen(false); }}>
              {tr("切换到知识图谱视图", "Show graph")}
            </Command.Item>
            <Command.Item
              value="切换深色浅色模式 theme dark"
              onSelect={() => {
                setTheme(theme === "dark" ? "light" : "dark");
                setPaletteOpen(false);
              }}
            >
              {tr("切换", "Switch to ")}{theme === "dark" ? tr("浅色", "light") : tr("深色", "dark")}{tr("模式", " mode")}
            </Command.Item>
            <Command.Item value="打开复盘与收益统计 review roi portfolio" onSelect={() => { setReviewOpen(true); setPaletteOpen(false); }}>
              {tr("查看复盘与收益统计", "Open Review & ROI")}
            </Command.Item>
            <Command.Item value="打开评分标准 rubric" onSelect={() => { setRubricOpen(true); setPaletteOpen(false); }}>
              {tr("查看评分标准", "Scoring")} {policy.version || "v1"}
            </Command.Item>
          </Command.Group>
          <Command.Group heading={tr("筛选", "Filter")}>
            {["全部", "优先提案", "讨论候选"].map((v) => (
              <Command.Item
                key={"tier-" + labelFor(v)}
                value={tr("按分级筛选 ", "Filter by tier ") + labelFor(v)}
                onSelect={() => {
                  setTier(v);
                  setPaletteOpen(false);
                }}
              >
                {tr("分级：", "Tier: ")}{labelFor(v)}
              </Command.Item>
            ))}
            {["全部", ...STATUSES].map((v) => (
              <Command.Item
                key={"status-" + labelFor(v)}
                value={tr("按状态筛选 ", "Filter by decision ") + labelFor(v)}
                onSelect={() => {
                  setStatusFilter(v);
                  setPaletteOpen(false);
                }}
              >
                {tr("状态：", "Decision: ")}{labelFor(v)}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading={tr("反馈", "Feedback")}>
            <Command.Item value="复制待同步反馈 copy feedback" onSelect={() => { copyFeedback(); setPaletteOpen(false); }}>
              {tr("复制待同步反馈", "Copy feedback")}{feedbackText ? tr("：", ": ") + feedbackText : ""}
            </Command.Item>
            <Command.Item value="清除本地标记 clear" onSelect={() => { clearMarks(); setPaletteOpen(false); }}>
              {tr("清除本地标记", "Clear local changes")}
            </Command.Item>
          </Command.Group>
        </Command.List>
        <div className="cmdk-foot">
          <span>{tr("↑↓ 选择", "↑↓ Select")}</span>
          <span>{tr("↵ 执行", "↵ Run")}</span>
          <span>{tr("Esc 关闭", "Esc Close")}</span>
        </div>
      </Command.Dialog>

      <Toaster
        position="bottom-right"
        theme={theme}
        richColors
        closeButton={false}
        offset={{ bottom: 20, right: 16 }}
        mobileOffset={{ bottom: 16, right: 12, left: 12 }}
      />
    </>
  );
}
