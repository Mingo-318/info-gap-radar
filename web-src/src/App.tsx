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
import { STATUSES, type Card, type Dimension, type RadarData, type Status } from "./types";
import { Backdrop, RadarScope, shock } from "./fx";
import { GraphView, TYPE_META, type GraphData } from "./GraphView";

const STATUS_KEY = "info-gap-radar-status-v1";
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
type Marks = Record<string, Status>;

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
            <span className="bar-name">{SHORT_DIMS[d.name] || d.name}</span>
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
        aria-label={card.id + " 评分 " + card.score + "，查看五维评分明细"}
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
                {card.score} 分 · {card.tier}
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
      aria-label={id + " 我的标记"}
      onChange={(e) => onChange(id, e.target.value as Status)}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {s}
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
          onClick={(e) => onCopy(verb + " " + id, { x: e.clientX, y: e.clientY })}
        >
          复制：{verb} {id}
        </button>
      ))}
    </div>
  );
}

function Details({ card, dims }: { card: Card; dims: Dimension[] }) {
  const links: { label: string; url: string }[] = [];
  const src = safeUrl(card.source_url);
  if (src) links.push({ label: "原帖", url: src });
  for (const s of card.supporting_sources || []) {
    const u = safeUrl(s.url);
    if (u) links.push({ label: s.label, url: u });
  }
  return (
    <div className="detail-grid">
      <section>
        <h3>评分拆解</h3>
        <DimBars card={card} dims={dims} />
        <p className="muted">{card.score_reason}</p>
      </section>
      <section>
        <h3>完整机会说明</h3>
        <p>{card.opportunity}</p>
        <h3>信息差（完整）</h3>
        <p>{card.info_gap}</p>
      </section>
      <section>
        <h3>你的切入方式（完整）</h3>
        <p>{card.fit_for_user}</p>
        <h3>最小验证步骤（完整）</h3>
        <p>{card.first_step}</p>
      </section>
      <section>
        <h3>成本与风险</h3>
        <p>{card.risks_and_cost}</p>
        <h3>来源明细</h3>
        <p>
          {card.source_author}（{card.source_handle}） · {card.source_time_cst} 北京时间 · {card.metrics}
        </p>
        <p className="muted">
          <b>核实说明：</b>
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
  index,
  onStatus,
  onCopy,
  onToggle,
}: {
  card: Card;
  dims: Dimension[];
  status: Status;
  expanded: boolean;
  highlight: boolean;
  index: number;
  onStatus: (id: string, s: Status) => void;
  onCopy: (text: string) => void;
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
            <span className={"pill tier " + tone}>{card.tier}</span>
            <span className={"pill ver " + (card.verification_status === "已核实" ? "ok" : "warn")}>
              {card.verification_status}
            </span>
          </div>
          <h2 className="title">{card.title}</h2>
        </div>
        <label className="status-wrap">
          <span>我的标记</span>
          <StatusSelect id={card.id} value={status} onChange={onStatus} />
        </label>
      </div>

      <div className="glance">
        <div className="g g-gap">
          <div className="g-label">信息差在哪</div>
          <p>{firstSentence(card.info_gap)}</p>
        </div>
        <div className="g">
          <div className="g-label">你能怎么切入</div>
          <p>{firstSentence(card.fit_for_user)}</p>
        </div>
        <div className="g">
          <div className="g-label">最小验证一步</div>
          <p>{firstStepShort(card.first_step)}</p>
        </div>
      </div>

      <div className="actions">
        <CopyButtons id={card.id} onCopy={onCopy} />
        <div className="right-group">
          {src && (
            <a className="btn link" href={src} target="_blank" rel="noopener noreferrer">
              原帖链接 ↗
            </a>
          )}
          <button type="button" className="btn primary" aria-expanded={expanded} onClick={() => onToggle(card.id)}>
            {expanded ? "收起" : "展开详情"}
          </button>
        </div>
      </div>

      <div className="details-anim" data-open={expanded ? "true" : "false"} aria-hidden={!expanded} inert={!expanded ? true : undefined}>
        <div className="details-clip">
          <div className="details">
            <Details card={card} dims={dims} />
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
  onCopy: (text: string, origin?: { x: number; y: number }) => void;
  onToggle: (id: string) => void;
}) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "score", desc: true }]);

  const columns = useMemo<ColumnDef<Card>[]>(
    () => [
      {
        id: "score",
        header: "评分",
        accessorFn: (c) => c.score,
        cell: (info) => <ScoreBadge card={info.row.original} dims={dims} size="sm" />,
      },
      {
        id: "id",
        header: "编号",
        accessorFn: (c) => c.id,
        cell: (info) => <span className="cid">{info.row.original.id}</span>,
      },
      {
        id: "title",
        header: "标题与信息差摘要",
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
        header: "分级",
        accessorFn: (c) => c.tier,
        cell: (info) => (
          <span className={"pill tier " + scoreTone(info.row.original.score)}>{info.row.original.tier}</span>
        ),
      },
      {
        id: "verification",
        header: "核实",
        accessorFn: (c) => c.verification_status,
        cell: (info) => (
          <span className={"pill ver " + (info.row.original.verification_status === "已核实" ? "ok" : "warn")}>
            {info.row.original.verification_status}
          </span>
        ),
      },
      {
        id: "time",
        header: "来源时间",
        accessorFn: (c) => c.source_time_cst,
        cell: (info) => <span className="t-time">{info.row.original.source_time_cst}</span>,
      },
      {
        id: "status",
        header: "我的标记",
        accessorFn: (c) => statusOf(c),
        enableSorting: false,
        cell: (info) => <StatusSelect id={info.row.original.id} value={statusOf(info.row.original)} onChange={onStatus} />,
      },
      {
        id: "actions",
        header: "操作",
        enableSorting: false,
        cell: (info) => {
          const c = info.row.original;
          const src = safeUrl(c.source_url);
          return (
            <div className="t-actions">
              <button type="button" className="btn xs" onClick={(e) => onCopy("深入 " + c.id, { x: e.clientX, y: e.clientY })} title={"复制：深入 " + c.id}>
                深入
              </button>
              <button type="button" className="btn xs" onClick={(e) => onCopy("采用 " + c.id, { x: e.clientX, y: e.clientY })} title={"复制：采用 " + c.id}>
                采用
              </button>
              <button type="button" className="btn xs" onClick={(e) => onCopy("跳过 " + c.id, { x: e.clientX, y: e.clientY })} title={"复制：跳过 " + c.id}>
                跳过
              </button>
              {src && (
                <a className="btn xs link" href={src} target="_blank" rel="noopener noreferrer">
                  原帖 ↗
                </a>
              )}
              <button type="button" className="btn xs primary" onClick={() => onToggle(c.id)}>
                {expanded[c.id] ? "收起" : "详情"}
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
            关闭
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------------- App ---------------- */

export default function App() {
  const data = (typeof window !== "undefined" && window.__RADAR_DATA__) || null;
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
  const [rubricOpen, setRubricOpen] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  const headerRef = useRef<HTMLElement | null>(null);
  const batchRef = useRef<HTMLDivElement | null>(null);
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const statusOf = useCallback(
    (c: Card): Status => {
      const m = marks[c.id];
      if (m && isStatus(m)) return m;
      return isStatus(c.status) ? c.status : "未确认";
    },
    [marks],
  );

  const onStatus = useCallback((id: string, s: Status) => {
    setMarks((prev) => {
      const next = { ...prev, [id]: s };
      writeJSON(STATUS_KEY, next);
      return next;
    });
    shock(id, s);
    toast.success(id + " 已标记为「" + s + "」", { description: "仅保存在本机浏览器" });
  }, []);

  const onCopy = useCallback((text: string, origin?: { x: number; y: number }) => {
    const m = /^(深入|采用|跳过)\s+(IG-\S+)/.exec(text);
    if (m) shock(m[2], m[1], origin && (origin.x || origin.y) ? origin : undefined);
    copyText(text).then((ok) => {
      if (ok) toast.success("已复制：" + text);
      else toast.error("复制失败，请手动复制：" + text);
    });
  }, []);

  const onToggle = useCallback((id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const switchView = useCallback((v: View, notify = true) => {
    setView(v);
    if (notify) toast("已切换到" + (v === "card" ? "卡片速览" : v === "table" ? "紧凑表格" : "知识图谱") + "视图");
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
    const sorted = cards.slice().sort((a, b) => a.id.localeCompare(b.id));
    for (const st of order) for (const c of sorted) if (statusOf(c) === st) parts.push(st + " " + c.id);
    return parts.join("；");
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
      toast("还没有标记任何卡片");
      return;
    }
    copyText(feedbackText).then((ok) => {
      if (ok) toast.success("已复制全部反馈", { description: feedbackText });
      else toast.error("复制失败，请手动复制：" + feedbackText);
    });
  }, [feedbackText]);

  const clearMarks = useCallback(() => {
    setMarks({});
    writeJSON(STATUS_KEY, {});
    toast("已清除本地标记");
  }, []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = cards.filter((c) => {
      if (tier !== "全部" && c.tier !== tier) return false;
      if (statusFilter !== "全部" && statusOf(c) !== statusFilter) return false;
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
  }, [cards, tier, statusFilter, query, sort, statusOf, view]);

  const jumpTo = useCallback(
    (id: string) => {
      setQuery("");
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

  const run = (state.runs || [])[state.runs!.length - 1] || {};
  const verified = run.verified_posts_in_window ?? run.verified_posts_checked ?? 0;
  const nPriority = cards.filter((c) => c.tier === "优先提案").length;
  const nDiscussion = cards.filter((c) => c.tier === "讨论候选").length;
  const reportDate = run.report_date || cards[0]?.report_date || "";
  const windowText =
    (state.window_start_cst || "") + " 至 " + (state.window_end_cst || "") + "（北京时间）";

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
        <h1>每日信息差雷达</h1>
        <p>没有读到数据。请先运行 render_html.py 生成 radar.html。</p>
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
              每日信息差雷达
              <span className="live-label">LIVE</span>
            </h1>
            <div className="win">
              {reportDate} · 扫描窗口 {windowText}
            </div>
          </div>
          <div className="kpis" data-kpis>
            <span className="kpi">
              <b>
                <NumberFlow value={verified} />
              </b>
              核实原帖
            </span>
            <span className="kpi">
              <b>
                <NumberFlow value={cards.length} />
              </b>
              入围卡片
            </span>
            <span className="kpi hi">
              <b>
                <NumberFlow value={nPriority} />
              </b>
              优先提案
            </span>
            <span className="kpi mid">
              <b>
                <NumberFlow value={nDiscussion} />
              </b>
              讨论候选
            </span>
          </div>
          <div className="top-actions">
            <button type="button" className="icon-btn kbd-btn" onClick={() => setPaletteOpen(true)} data-open-palette>
              搜索 <kbd>⌘K</kbd>
            </button>
            <Seg
              className="view-seg"
              dataAttr="view"
              label="视图"
              value={view}
              onChange={(v) => switchView(v as View)}
              options={[
                { value: "card", label: "卡片" },
                { value: "table", label: "表格" },
                { value: "graph", label: "图谱" },
              ]}
            />
            <button type="button" className="icon-btn" onClick={() => setRubricOpen(true)}>
              评分标准 v1
            </button>
            <button
              type="button"
              className={"icon-btn fx-btn" + (fxOn ? " on" : "")}
              onClick={() => setFx((v) => !v)}
              data-fx-toggle
              aria-pressed={fxOn}
              title={reducedMotion ? "系统已开启「减少动态效果」，动效已停用" : fx ? "切换到简洁模式" : "开启炫酷动效"}
            >
              <span className="fx-ico" aria-hidden="true">{fxOn ? "✦" : "○"}</span>
              {fxOn ? "炫酷动效" : "简洁模式"}
            </button>
            <button
              type="button"
              className="icon-btn theme-btn"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              data-theme-toggle
              aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
              title={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
            >
              <span className="theme-ico" aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
              {theme === "dark" ? "浅色" : "深色"}
            </button>
          </div>
        </div>
      </header>

      <main className="wrap">
        <section className="hero" data-hero>
          <RadarScope cards={cards} active={fxOn} />
          <div className="hero-text">
            <div className="hero-kicker"><span className="hero-dot" />实时扫描 · {reportDate}</div>
            <div className="hero-title">本期锁定 <b>{cards.length}</b> 个信息差信号</div>
            <div className="hero-sub">
              <span className="hero-chip pri"><i />优先提案 {nPriority}</span>
              <span className="hero-chip"><i />讨论候选 {nDiscussion}</span>
              <span className="hero-chip dim">核实原帖 {verified}</span>
            </div>
            <div className="hero-note">光点 = 入围卡片，更大更亮的是优先提案。点评分环看五维明细。</div>
          </div>
        </section>
        {view !== "graph" && (
        <div className="filters">
          <input
            className="search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题、编号或关键词，如 IG-001、GEO"
            aria-label="搜索"
          />
          <Seg
            label="分级"
            prefix="分级"
            dataAttr="tier"
            value={tier}
            onChange={setTier}
            options={["全部", "优先提案", "讨论候选"].map((v) => ({ value: v, label: v }))}
          />
          <Seg
            label="状态"
            prefix="状态"
            dataAttr="status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={["全部", ...STATUSES].map((v) => ({ value: v, label: v }))}
          />
          {view === "card" && (
            <select className="sort" value={sort} onChange={(e) => setSort(e.target.value as "score" | "new")} aria-label="排序">
              <option value="score">评分最高</option>
              <option value="new">最新</option>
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
            {allExpanded ? "全部收起" : "全部展开"}
          </button>
        </div>

                )}

        {view !== "graph" && <p className="count" data-count>
          显示 <NumberFlow value={visible.length} /> / {cards.length} 张
          {view === "table" && <span className="count-hint"> · 点击表头可按评分、编号、分级、核实或时间排序</span>}
        </p>}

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

        {view !== "graph" && visible.length === 0 && <div className="empty">没有符合当前筛选的卡片。</div>}

        {view === "graph" ? null : view === "card"
          ? <div className="card-list" key={tier + "|" + statusFilter + "|" + sort}>
            {visible.map((c, i) => (
              <CardItem
                key={c.id}
                index={i}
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

      {feedbackText && (
        <div className="batch" role="status" data-batch ref={batchRef}>
          <span className="sum">{feedbackText}</span>
          <button type="button" onClick={copyFeedback}>
            一键复制今日全部反馈
          </button>
          <button type="button" className="ghost" onClick={clearMarks}>
            清除
          </button>
        </div>
      )}

      {rubricOpen && (
        <Modal title={"评分标准 " + (policy.version || "v1")} onClose={() => setRubricOpen(false)}>
          {policy.goal && <p>{policy.goal}</p>}
          <table className="rubric">
            <thead>
              <tr>
                <th>评分项</th>
                <th>满分</th>
              </tr>
            </thead>
            <tbody>
              {dims.map((d) => (
                <tr key={d.name}>
                  <td>{d.name}</td>
                  <td>{d.max}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <b>硬性上限</b>
          <ul>
            {(policy.rubric?.hard_caps || []).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p>
            <b>分级：</b>
            {Object.entries(policy.rubric?.tiers || {})
              .map(([k, v]) => v + " 为" + k)
              .join("；")}
            。每天最多 {policy.daily_limit ?? 5} 张，不凑数。
          </p>
          <p>
            <b>合规红线：</b>
            {(policy.red_lines || []).join("、")}。
          </p>
        </Modal>
      )}

      <Command.Dialog
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        label="搜索与命令"
        overlayClassName="cmdk-overlay"
        contentClassName="cmdk-dialog"
      >
        <Command.Input placeholder="搜索卡片编号、标题、关键词，或输入命令…" autoFocus />
        <Command.List>
          <Command.Empty>没有匹配的卡片或命令。</Command.Empty>
          {graph.nodes.length > 0 && (
            <Command.Group heading="知识图谱节点">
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
          <Command.Group heading="卡片">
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
          <Command.Group heading="视图与外观">
            <Command.Item value="切换到卡片视图 card" onSelect={() => { switchView("card"); setPaletteOpen(false); }}>
              切换到卡片速览视图
            </Command.Item>
            <Command.Item value="切换到表格视图 table" onSelect={() => { switchView("table"); setPaletteOpen(false); }}>
              切换到紧凑表格视图
            </Command.Item>
            <Command.Item value="切换到知识图谱视图 graph" onSelect={() => { switchView("graph"); setPaletteOpen(false); }}>
              切换到知识图谱视图
            </Command.Item>
            <Command.Item
              value="切换深色浅色模式 theme dark"
              onSelect={() => {
                setTheme(theme === "dark" ? "light" : "dark");
                setPaletteOpen(false);
              }}
            >
              切换{theme === "dark" ? "浅色" : "深色"}模式
            </Command.Item>
            <Command.Item value="打开评分标准 rubric" onSelect={() => { setRubricOpen(true); setPaletteOpen(false); }}>
              查看评分标准 v1
            </Command.Item>
          </Command.Group>
          <Command.Group heading="筛选">
            {["全部", "优先提案", "讨论候选"].map((v) => (
              <Command.Item
                key={"tier-" + v}
                value={"按分级筛选 " + v}
                onSelect={() => {
                  setTier(v);
                  setPaletteOpen(false);
                }}
              >
                分级：{v}
              </Command.Item>
            ))}
            {["全部", ...STATUSES].map((v) => (
              <Command.Item
                key={"status-" + v}
                value={"按状态筛选 " + v}
                onSelect={() => {
                  setStatusFilter(v);
                  setPaletteOpen(false);
                }}
              >
                状态：{v}
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="反馈">
            <Command.Item value="复制今日全部反馈 copy feedback" onSelect={() => { copyFeedback(); setPaletteOpen(false); }}>
              复制今日全部反馈{feedbackText ? "：" + feedbackText : ""}
            </Command.Item>
            <Command.Item value="清除本地标记 clear" onSelect={() => { clearMarks(); setPaletteOpen(false); }}>
              清除本地标记
            </Command.Item>
          </Command.Group>
        </Command.List>
        <div className="cmdk-foot">
          <span>↑↓ 选择</span>
          <span>↵ 执行</span>
          <span>Esc 关闭</span>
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
