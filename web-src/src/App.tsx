import { english, tr, labelFor, switchLanguage } from "./i18n";
import { createPortal } from "react-dom";
import enPrompt from "../../PROMPT_LITE.en.md?raw";
import zhPrompt from "../../PROMPT_LITE.md?raw";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { STATUSES, type Card, type Dimension, type RadarData, type Status } from "./types";
import { SearchHint, Icon } from "./fx";
import { GraphView, TYPE_META, type GraphData } from "./GraphView";

const STATUS_KEY = "info-gap-radar-status-v2:" + location.pathname;
// Match radar_cli.LEGACY_FIT_KEY without publishing a personal identifier.
const LEGACY_FIT_KEY = "fit_for_" + String.fromCharCode(119, 117, 95, 109, 101, 110, 103);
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
type Marks = Record<string, { status: Status; original: string; source: string }>;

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
  const m = /[。！？]/.exec(t);
  let s = m ? t.slice(0, m.index + 1) : t;
  if (s.length > limit) s = trimCut(s.slice(0, limit - 1), limit).replace(/[，；、\s]+$/, "") + "…";
  return s;
}

export function firstStepShort(text: string, limit = 110) {
  const t = (text || "").trim();
  const parts = t.split(/(?=\d+）)/).map((p) => p.trim()).filter(Boolean);
  let s = (parts[0] || t).replace(/^\d+）/, "").trim();
  if (s.length > limit) s = trimCut(s.slice(0, limit - 1), limit).replace(/[，；、\s]+$/, "") + "…";
  return s;
}

function scoreTone(score: number) {
  if (score >= 80) return "hi";
  if (score >= 60) return "mid";
  return "low";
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

function LanguageSwitch({ motion }: { motion: boolean }) {
  const current = english ? "en" : "zh";
  const [lang, setLang] = useState(current);
  useEffect(() => {
    if (lang === current) return;
    const timer = window.setTimeout(switchLanguage, motion ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [current, lang, motion]);
  return <Seg className="language" label={tr("语言", "Language")} value={lang} onChange={setLang}
    options={[{ value: "zh", label: "中文" }, { value: "en", label: "EN" }]} />;
}

function ScoreRing({ score }: { score: number }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <span className="ring">
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r="27" />
        <circle cx="30" cy="30" r="27" pathLength="100" strokeDasharray="100"
          strokeDashoffset={100 - (ready ? Math.min(100, Math.max(0, score)) : 0)} />
      </svg>
      <NumberFlow value={ready ? score : 0} animated={document.documentElement.dataset.fx !== "off"} />
    </span>
  );
}

function DimBars({ card, dims }: { card: Card; dims: Dimension[] }) {
  const [selected, setSelected] = useState("");
  return (
    <div className="bars">
      {dims.map(d => {
        const val = Number(card.score_breakdown?.[d.name] ?? 0);
        const pct = d.max ? Math.max(0, Math.min(100, val * 100 / d.max)) : 0;
        return (
          <button type="button" className="bar-row" key={d.name} aria-pressed={selected === d.name}
            onClick={() => setSelected(selected === d.name ? "" : d.name)}>
            <span className="bar-name">{labelFor(SHORT_DIMS[d.name] || d.name)}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: pct + "%" }} />
            </span>
            <span className="bar-val">{val}<small>/{d.max}</small></span>
          </button>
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
  const role = useRole(context, { role: "dialog" });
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
        <ScoreRing score={card.score} />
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

function CopyButtons({ id, onCopy }: { id: string; onCopy: (text: string) => void }) {
  return (
    <div className="copy-group">
      {(["深入", "采用", "跳过"] as const).map((verb) => (
        <button
          key={verb}
          type="button"
          className="btn"
          data-copy-verb={verb}
          onClick={() => onCopy(labelFor(verb) + " " + id)}
        >
          {tr("复制：", "Copy: ")}{labelFor(verb)} {id}
        </button>
      ))}
    </div>
  );
}

function Details({ card, dims, open = true }: { card: Card; dims: Dimension[]; open?: boolean }) {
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
        <h3 className="breakdown-heading">
          {tr("评分拆解", "Score breakdown")}
          <NumberFlow value={open ? card.score : 0} animated={document.documentElement.dataset.fx !== "off"} />
        </h3>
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
        <p>{card.fit_for_user}</p>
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
        <p className="links">
          {links.map((l) => (
            <a key={l.url + l.label} href={l.url} target="_blank" rel="noopener noreferrer">
              {l.label} ↗
            </a>
          ))}
        </p>
      </section>
    </div>
  );
}

/* ---------------- Card view ---------------- */

function CardItem({
  card,
  dims,
  status,
  expanded,
  highlight,
  onStatus,
  onCopy,
  onToggle,
}: {
  card: Card;
  dims: Dimension[];
  status: Status;
  expanded: boolean;
  highlight: boolean;
  onStatus: (id: string, s: Status) => void;
  onCopy: (text: string) => void;
  onToggle: (id: string) => void;
}) {
  const tone = scoreTone(card.score);
  const src = safeUrl(card.source_url);
  const priority = card.tier === "优先提案";
  return (
    <article
      className={"card " + tone + (priority ? " priority" : "") + (highlight ? " flash" : "")}
      id={"card-" + card.id}
      data-card={card.id}
      data-tier={card.tier}
      data-expanded={expanded}
    >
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
          <p>{firstSentence(card.fit_for_user)}</p>
        </div>
        <div className="g">
          <div className="g-label">{tr("最小验证一步", "First test")}</div>
          <p>{firstStepShort(card.first_step)}</p>
        </div>
      </div>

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

      <div className="details-anim" data-open={expanded ? "true" : "false"} aria-hidden={!expanded} inert={!expanded ? true : undefined}>
        <div className="details-clip">
          <div className="details">
            <Details card={card} dims={dims} open={expanded} />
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
  onToggle,
}: {
  cards: Card[];
  dims: Dimension[];
  statusOf: (c: Card) => Status;
  expanded: Record<string, boolean>;
  highlight: string | null;
  onStatus: (id: string, s: Status) => void;
  onCopy: (text: string) => void;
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
              <button type="button" className="btn xs" onClick={() => onCopy(labelFor("深入") + " " + c.id)} title={tr("复制：深入 ", "Copy: Explore ") + c.id}>
                {tr("深入", "Explore")}
              </button>
              <button type="button" className="btn xs" onClick={() => onCopy(labelFor("采用") + " " + c.id)} title={tr("复制：采用 ", "Copy: Adopt ") + c.id}>
                {tr("采用", "Adopt")}
              </button>
              <button type="button" className="btn xs" onClick={() => onCopy(labelFor("跳过") + " " + c.id)} title={tr("复制：跳过 ", "Copy: Skip ") + c.id}>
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
                data-tier={c.tier}
                data-expanded={!!expanded[c.id]}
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
                        <Details card={c} dims={dims} />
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
          <button className="btn primary" onClick={() => start(prompt)}>{tr("再次复制", "Copy again")}</button>
          <a className="btn link" href="https://github.com/Mingo-318/info-gap-radar" target="_blank" rel="noreferrer">{tr("查看 GitHub 项目", "View on GitHub")} ↗</a>
        </Modal>, document.body
      )}
    </>
  );
}

/* ---------------- App ---------------- */

export default function App() {
  const raw = window.__RADAR_DATA__;
  const data = english && raw?.demoEn ? raw.demoEn : raw;
  const cards = useMemo(() => (data?.cards || []).map(c => ({
    ...c, fit_for_user: c.fit_for_user ?? (c as Card & Record<string, string>)[LEGACY_FIT_KEY] ?? "",
  })), [data]);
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
  const [statusFilter, setStatusFilter] = useState("当前");
  const [sort, setSort] = useState<"score" | "new">("score");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [rubricOpen, setRubricOpen] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [focus, setFocus] = useState(false);
  const dockRef = useRef<HTMLElement>(null);
  const batchRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!filtersOpen) return;
    const outside = (e: PointerEvent) => {
      if (!dockRef.current?.contains(e.target as Node)) setFiltersOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [filtersOpen]);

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
      if (e.key === "Escape") setFiltersOpen(false);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFiltersOpen(false);
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusOf = useCallback(
    (c: Card): Status => {
      const m = marks[c.id];
      if (m && m.original === c.status && m.source === c.source_url && isStatus(m.status)) return m.status;
      return isStatus(c.status) ? c.status : "未确认";
    },
    [marks],
  );

  const updateMark = useCallback((id: string, mark?: Marks[string]) => {
    setMarks(prev => {
      const next = { ...prev };
      if (mark) next[id] = mark;
      else delete next[id];
      writeJSON(STATUS_KEY, next);
      return next;
    });
  }, []);

  const onStatus = useCallback((id: string, s: Status) => {
    const card = cards.find(c => c.id === id);
    if (!card) return;
    const previous = marks[id];
    const reset = s === "未确认" || s === card.status;
    const el = document.getElementById("card-" + id);
    if (fxOn && s === "跳过" && el) {
      setLeaving(ids => [...ids, id]);
      const fade = el.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.98)" }], { duration: 180, easing: "ease-out" });
      const finish = () => setLeaving(ids => ids.filter(value => value !== id));
      fade.onfinish = fade.oncancel = finish;
    }
    updateMark(id, reset ? undefined : { status: s, original: card.status, source: card.source_url });
    const message = reset ? id + tr(" 已恢复文件中的状态", " restored to its saved status")
      : id + tr(" 已标记为「", " marked as ") + labelFor(s) + tr("」", "");
    toast(message, {
      id, description: reset ? undefined : tr("复制反馈发给助手后，才能写入工作区", "Send feedback to save this decision."),
      action: s === "跳过" ? { label: tr("撤销", "Undo"), onClick: () => updateMark(id, previous) } : undefined,
    });
  }, [cards, marks, fxOn, updateMark]);

  const onCopy = useCallback((text: string) => {
    copyText(text).then((ok) => {
      if (ok) toast.success(tr("已复制：", "Copied: ") + text);
      else toast.error(tr("复制失败，请手动复制：", "Copy manually: ") + text);
    });
  }, []);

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
      setStatusFilter(cards.some(c => c.id === cardId && statusOf(c) === "跳过") ? "跳过" : "当前");
      setHighlight(cardId);
      window.clearTimeout(flashTimer.current);
      flashTimer.current = window.setTimeout(() => setHighlight(null), 2200);
      window.setTimeout(() => {
        const el = document.getElementById("card-" + cardId);
        if (el) el.scrollIntoView({ behavior: fxOn ? "smooth" : "instant", block: "center" });
      }, 120);
    },
    [cards, statusOf, fxOn],
  );

  const feedbackText = useMemo(() => {
    const order: Status[] = ["深入", "采用", "保留", "跳过"];
    const parts: string[] = [];
    const sorted = cards.filter(c => statusOf(c) !== c.status).sort((a, b) => a.id.localeCompare(b.id));
    for (const st of order) for (const c of sorted) if (statusOf(c) === st) parts.push(labelFor(st) + " " + c.id);
    return parts.join(tr("；", "; "));
  }, [cards, statusOf]);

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
    toast.dismiss();
    setMarks({});
    writeJSON(STATUS_KEY, {});
    toast(tr("已清除本地标记，恢复文件中的状态", "Local changes cleared. Saved decisions restored."));
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = cards.filter((c) => {
      if (period && c.report_date !== period) return false;
      if (tier !== "全部" && c.tier !== tier) return false;
      const status = statusOf(c);
      if (!leaving.includes(c.id) && (statusFilter === "当前" ? status === "跳过" : status !== statusFilter)) return false;
      if (q) {
        const blob = [c.id, c.title, c.info_gap, c.fit_for_user, c.opportunity, c.first_step, c.source_author, c.source_handle, c.tier]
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
  }, [cards, period, tier, statusFilter, query, sort, statusOf, view, leaving]);

  const current = useMemo(() => cards.filter(c => c.report_date === reportDate), [cards, reportDate]);
  const verified = run.verified_posts_in_window ?? run.verified_posts_checked;
  const nPriority = visible.filter(c => c.tier === "优先提案").length;
  const nDiscussion = visible.filter(c => c.tier === "讨论候选").length;
  const windowText = state.window_start_cst && state.window_end_cst
    ? state.window_start_cst + tr(" 至 ", " to ") + state.window_end_cst + tr("（北京时间）", " (UTC+8)")
    : tr("尚未记录扫描窗口", "No scan yet");

  const allExpanded = visible.length > 0 && visible.every((c) => expanded[c.id]);

  const filtered = !!query || period !== reportDate || tier !== "全部" || statusFilter !== "当前";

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
      <header className="top">
        <div className="top-in">
          <h1><Icon name="radar" />{tr("每日信息差雷达", "Info Gap Radar")}
            <span className="live-label">{demo ? tr("示例", "Demo") : tr("离线", "Offline")}</span>
          </h1>
          <div className="top-actions">
            <LanguageSwitch motion={fxOn} />
            <button type="button" className="icon-btn" onClick={() => setRubricOpen(true)}>
              {tr("评分标准", "Scoring")} {policy.version || "v1"}
            </button>
            <button
              type="button"
              className={"icon-btn fx-btn" + (fxOn ? " on" : "")}
              onClick={() => setFx((v) => !v)}
              disabled={reducedMotion}
              data-fx-toggle
              aria-pressed={fxOn}
              aria-label={tr("动效", "Effects")}
              title={reducedMotion ? tr("系统已开启「减少动态效果」，动效已停用", "Reduced motion enabled") : fx ? tr("关闭动效", "Disable effects") : tr("开启动效", "Enable effects")}
            >
              <span className="fx-ico" aria-hidden="true">{fxOn ? "✦" : "○"}</span>
              {fxOn ? tr("动效开启", "Effects on") : tr("动效关闭", "Effects off")}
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

      <main className="wrap" data-focus={focus}>
        <section className="hero" data-hero>
          <div>
            <h2>{demo ? tr("哪些机会值得你花时间？", "Which ideas are worth testing?") : tr("机会概览", "Opportunity overview")}</h2>
            <p>{demo ? tr("浏览示例，或让联网 AI 按你的技能和预算寻找机会。", "Explore samples or ask AI to find opportunities that fit your skills and budget.") : windowText}</p>
          </div>
          {demo && <DemoStart />}
        </section>
        {view !== "graph" && (
          <>
          <div className="kpis" data-kpis>
            <span className="kpi">
              <b>
                {verified == null ? "—" : <NumberFlow animated={fxOn} value={verified} />}
              </b>
              {tr("本期核实", "Checked")}
            </span>
            <span className="kpi">
              <b>
                <NumberFlow animated={fxOn} value={visible.length} />
              </b>
              {tr("当前机会", "In view")}
            </span>
            <span className="kpi hi">
              <b>
                <NumberFlow animated={fxOn} value={nPriority} />
              </b>
              {tr("优先提案", "Priority")}
            </span>
            <span className="kpi mid">
              <b>
                <NumberFlow animated={fxOn} value={nDiscussion} />
              </b>
              {tr("讨论候选", "Consider")}
            </span>
          </div>
            <div className="toolbar">
              {reportDate && (
                <select className="sort" aria-label={tr("报告日期", "Report date")} value={period} onChange={e => setPeriod(e.target.value)}>
                  <option value={reportDate}>{tr("本期", "Latest")} · {reportDate}</option>
                  <option value="">{tr("全部日期", "All dates")}</option>
                  {reportDates.filter(d => d !== reportDate).map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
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
            {filtered && <button className="reset" onClick={() => {
              setPeriod(reportDate); setQuery(""); setTier("全部"); setStatusFilter("当前");
            }}>{[query, tier, statusFilter, period || tr("全部日期", "All dates")].filter(v => v && v !== "全部" && v !== "当前").map(labelFor).join(" · ")} × {tr("重置", "Reset")}</button>}
          </>
        )}

        {view === "graph" && (
          <GraphView
            graph={graph}
            focusId={graphFocus.id}
            focusNonce={graphFocus.nonce}
            dark={theme === "dark"}
            fxOn={fxOn}
            onOpenCard={openCardFromGraph}
          />
        )}

        {view !== "graph" && visible.length === 0 && <div className="empty">{!cards.length ? tr("还没有机会卡。", "No cards yet.") : period === reportDate && !current.length ? tr("本期无新增。选择“全部日期”查看历史机会。", "No new cards. Choose All dates to browse earlier reports.") : tr("没有符合当前筛选的卡片。", "No cards match your filters.")}</div>}

        {view === "graph" ? null : view === "card"
          ? <div className="card-list">
            {visible.map((c) => (
              <CardItem
                key={c.id}
                card={c}
                dims={dims}
                status={statusOf(c)}
                expanded={!!expanded[c.id]}
                highlight={highlight === c.id}
                onStatus={onStatus}
                onCopy={onCopy}
                onToggle={onToggle}
              />
            ))}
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
                onToggle={onToggle}
              />
            )}
      </main>

      <nav className="dock" ref={dockRef} aria-label={tr("看板控制", "Dashboard controls")}>
        <button className="quick" type="button" data-open-palette aria-label={tr("搜索", "Search")}
          onClick={() => { setFiltersOpen(false); setPaletteOpen(true); }}>
          <Icon name="search" /><SearchHint motion={fxOn} /><kbd>Ctrl K</kbd>
        </button>
        <Seg
          className="view-seg"
          dataAttr="view"
          label={tr("视图", "View")}
          value={view}
          onChange={(v) => { setFiltersOpen(false); switchView(v as View); }}
          options={[
            { value: "card", label: tr("卡片", "Cards") },
            { value: "table", label: tr("表格", "Table") },
            { value: "graph", label: tr("图谱", "Graph") },
          ]}
        />
        {view !== "graph" && <>
          <button type="button" className="dock-tool" aria-pressed={focus} data-focus-toggle
            aria-label={tr("专注优先提案", "Focus on priority")} title={tr("专注优先提案", "Focus on priority")}
            onClick={() => { setFiltersOpen(false); setFocus(!focus); }}>
            <Icon name="focus" /><span>{tr("专注", "Focus")}</span>
          </button>
          <button type="button" className="dock-tool" aria-expanded={filtersOpen} aria-controls="radar-filters"
            aria-label={tr("筛选", "Filter")} data-filtered={filtered} onClick={() => setFiltersOpen(!filtersOpen)}>
            <Icon name="filter" /><span>{tr("筛选", "Filter")}</span>
          </button>
          <div id="radar-filters" className="filters" hidden={!filtersOpen}>
            <div className="filter-head">
              <span data-count>{tr("显示", "Showing")} <NumberFlow animated={fxOn} value={visible.length} /> / {cards.length}</span>
              <button className="icon-btn" onClick={() => setFiltersOpen(false)}>{tr("完成", "Done")}</button>
            </div>
            <input
              className="search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("搜索标题、编号或关键词", "Search title, ID or keyword")}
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
              dataAttr="status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={["当前", ...STATUSES].map((v) => ({ value: v, label: labelFor(v) }))}
            />
            <small>{tr("默认隐藏已跳过的卡片。选择「跳过」可查看。", "Skipped cards are hidden by default. Choose Skip to view them.")}</small>
          </div>
        </>}
      </nav>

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
                onSelect={() => openCardFromGraph(c.id)}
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
                  if (view === "graph") setView("card");
                  setTier(v);
                  setPaletteOpen(false);
                }}
              >
                {tr("分级：", "Tier: ")}{labelFor(v)}
              </Command.Item>
            ))}
            {["当前", ...STATUSES].map((v) => (
              <Command.Item
                key={"status-" + labelFor(v)}
                value={tr("按状态筛选 ", "Filter by decision ") + labelFor(v)}
                onSelect={() => {
                  if (view === "graph") setView("card");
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
        position="top-right"
        theme={theme}
        closeButton={false}
        offset={{ top: 20, right: 16 }}
        mobileOffset={{ top: 16, right: 12, left: 12 }}
      />
    </>
  );
}
