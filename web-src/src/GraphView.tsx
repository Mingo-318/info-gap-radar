import { tr, labelFor } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";

export type NodeType = "capability" | "note" | "opportunity" | "channel" | "constraint";

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  short?: string;
  summary?: string;
  points?: string[];
  cardId?: string;
  url?: string;
  date?: string;
  score?: number;
  tier?: string;
  private?: boolean;
}
export interface GraphEdge {
  source: string;
  target: string;
  relation: string;
  strength?: number;
  note?: string;
}
export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  title?: string;
  updated?: string;
}

export const TYPE_ORDER: NodeType[] = ["capability", "note", "opportunity", "channel", "constraint"];
export const TYPE_META: Record<NodeType, { label: string; dark: string; light: string }> = {
  capability: { label: tr("能力与资产", "Skills & assets"), dark: "#3b82f6", light: "#2563eb" },
  note: { label: tr("技术笔记", "Notes"), dark: "#a855f7", light: "#7e22ce" },
  opportunity: { label: tr("信息差机会", "Opportunities"), dark: "#2dd4bf", light: "#0d9488" },
  channel: { label: tr("渠道与交付", "Channels"), dark: "#f59e0b", light: "#b45309" },
  constraint: { label: tr("约束与风险", "Constraints"), dark: "#ef4444", light: "#dc2626" },
};

interface Sim {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  fixed: boolean;
}
interface ViewT {
  k: number;
  x: number;
  y: number;
}

function hexA(hex: string, a: number) {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
}

function safeUrl(url?: string) {
  const u = (url || "").trim();
  return /^https?:\/\//i.test(u) ? u : "";
}

export function GraphView({
  graph,
  focusId,
  focusNonce,
  dark,
  fxOn,
  onOpenCard,
}: {
  graph: GraphData;
  focusId: string | null;
  focusNonce: number;
  dark: boolean;
  fxOn: boolean;
  onOpenCard: (cardId: string) => void;
}) {
  const nodes = graph.nodes || [];
  const edges = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    return (graph.edges || []).filter((e) => ids.has(e.source) && ids.has(e.target));
  }, [graph.edges, nodes]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const e of edges) {
      d.set(e.source, (d.get(e.source) || 0) + 1);
      d.set(e.target, (d.get(e.target) || 0) + 1);
    }
    return d;
  }, [edges]);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<Map<string, Sim>>(new Map());
  const alphaRef = useRef(1);
  const viewRef = useRef<ViewT>({ k: 1, x: 0, y: 0 });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const rafRef = useRef(0);
  const runningRef = useRef(false);
  const timeRef = useRef(0);
  const userMovedView = useRef(false);
  const fittedOnce = useRef(false);

  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState("");
  const [, force] = useState(0);

  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const hoverRef = useRef<string | null>(null);
  hoverRef.current = hover;

  const neighbors = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const n of nodes) m.set(n.id, new Set());
    for (const e of edges) {
      m.get(e.source)?.add(e.target);
      m.get(e.target)?.add(e.source);
    }
    return m;
  }, [nodes, edges]);

  const visibleNode = useCallback((n: GraphNode) => !hidden[n.type], [hidden]);
  const visibleIds = useMemo(() => new Set(nodes.filter(visibleNode).map((n) => n.id)), [nodes, visibleNode]);

  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return null;
    return new Set(
      nodes
        .filter((n) => [n.id, n.label, n.short, n.summary, n.cardId, ...(n.points || [])].join(" ").toLowerCase().includes(q))
        .map((n) => n.id),
    );
  }, [filter, nodes]);
  const matchesRef = useRef<Set<string> | null>(null);
  matchesRef.current = matches;
  const visibleIdsRef = useRef(visibleIds);
  visibleIdsRef.current = visibleIds;

  const colorOf = useCallback((t: NodeType) => (dark ? TYPE_META[t].dark : TYPE_META[t].light), [dark]);

  /* ---------- layout init ---------- */
  useEffect(() => {
    const sim = simRef.current;
    const R = 230;
    nodes.forEach((n, i) => {
      if (sim.has(n.id)) return;
      const a = (i / Math.max(1, nodes.length)) * Math.PI * 2 - Math.PI / 2;
      const ring = n.type === "opportunity" ? 0.55 : n.type === "constraint" ? 1.15 : 1;
      sim.set(n.id, { id: n.id, x: Math.cos(a) * R * ring + (i % 3) * 6, y: Math.sin(a) * R * ring * 0.8, vx: 0, vy: 0, r: 10, fixed: false });
    });
    for (const s of Array.from(sim.keys())) if (!byId.has(s)) sim.delete(s);
    alphaRef.current = 1;
    kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, byId]);

  const radiusOf = useCallback(
    (n: GraphNode) => {
      const d = degree.get(n.id) || 0;
      let r = 9 + Math.min(7, d * 1.1);
      if (n.type === "opportunity" && (n.score || 0) >= 80) r += 3;
      return r;
    },
    [degree],
  );

  /* ---------- physics ---------- */
  const step = useCallback(() => {
    const sim = simRef.current;
    const list = nodes.filter((n) => visibleIds.has(n.id)).map((n) => sim.get(n.id)!).filter(Boolean);
    const alpha = alphaRef.current;
    const narrow = sizeRef.current.w < 600;
    // repulsion
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) {
          dx = (Math.random() - 0.5) * 2;
          dy = (Math.random() - 0.5) * 2;
          d2 = dx * dx + dy * dy + 0.01;
        }
        const d = Math.sqrt(d2);
        const f = (narrow ? 26000 : 16000) / d2;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }
    // springs
    for (const e of edges) {
      if (!visibleIds.has(e.source) || !visibleIds.has(e.target)) continue;
      const a = sim.get(e.source);
      const b = sim.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const rest = (narrow ? 165 : 150) - (e.strength || 1) * 8;
      const f = (d - rest) * 0.035;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }
    // minimum separation of node + label footprints (label sits under the node)
    const foot = (s: Sim) => {
      const n = byId.get(s.id);
      const text = n ? n.short || n.label : "";
      let tw = 0;
      for (const ch of text) tw += ch.charCodeAt(0) > 255 ? 12 : 7;
      const r = n ? radiusOf(n) : 12;
      const inv = 1 / Math.max(0.3, viewRef.current.k || 1);
      return { hw: Math.max(r + 6, (tw / 2 + 4) * inv), top: r + 6, bot: r + 26 * inv };
    };
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const fa = foot(a);
        const fb = foot(b);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = fa.hw + fb.hw - Math.abs(dx);
        const aTop = a.y - fa.top, aBot = a.y + fa.bot;
        const bTop = b.y - fb.top, bBot = b.y + fb.bot;
        const overlapY = Math.min(aBot, bBot) - Math.max(aTop, bTop);
        if (overlapX > 0 && overlapY > 0) {
          if (overlapX < overlapY * 1.3) {
            const push = overlapX * 0.22 * (dx >= 0 ? 1 : -1);
            a.vx -= push;
            b.vx += push;
          } else {
            const push = overlapY * 0.24 * (dy >= 0 ? 1 : -1);
            a.vy -= push;
            b.vy += push;
          }
        }
      }
    }
    // centering + label spacing
    for (const s of list) {
      s.vx -= s.x * (narrow ? 0.006 : 0.01);
      s.vy -= s.y * (narrow ? 0.007 : 0.012);
    }
    for (const s of list) {
      if (s.fixed) {
        s.vx = 0;
        s.vy = 0;
        continue;
      }
      s.vx *= 0.78;
      s.vy *= 0.78;
      s.x += s.vx * alpha;
      s.y += s.vy * alpha;
    }
    // positional relaxation so label footprints stop overlapping even when velocities are damped
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          if (a.fixed && b.fixed) continue;
          const fa = foot(a);
          const fb = foot(b);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const overlapX = fa.hw + fb.hw + 4 - Math.abs(dx);
          const overlapY = Math.min(a.y + fa.bot, b.y + fb.bot) - Math.max(a.y - fa.top, b.y - fb.top) + 2;
          if (overlapX <= 0 || overlapY <= 0) continue;
          if (overlapX < overlapY) {
            const dir = dx >= 0 ? 1 : -1;
            const mv = overlapX * 0.5;
            if (!a.fixed) a.x -= dir * mv;
            if (!b.fixed) b.x += dir * mv;
          } else {
            const dir = dy >= 0 ? 1 : -1;
            const mv = overlapY * 0.5;
            if (!a.fixed) a.y -= dir * mv;
            if (!b.fixed) b.y += dir * mv;
          }
        }
      }
    }
    alphaRef.current = Math.max(0, alpha * 0.975 - 0.0005);
  }, [nodes, edges, visibleIds]);

  /* ---------- drawing ---------- */
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { w, h, dpr } = sizeRef.current;
    const view = viewRef.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // subtle star-grid
    ctx.save();
    ctx.strokeStyle = dark ? "rgba(125,211,252,0.06)" : "rgba(15,23,42,0.05)";
    ctx.lineWidth = 1;
    const gap = 40 * view.k;
    if (gap > 14) {
      const ox = ((view.x % gap) + gap) % gap;
      const oy = ((view.y % gap) + gap) % gap;
      ctx.beginPath();
      for (let x = ox; x < w; x += gap) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (let y = oy; y < h; y += gap) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.k, view.k);

    const sim = simRef.current;
    const sel = selectedRef.current;
    const hov = hoverRef.current;
    const focus = sel || hov;
    const nb = focus ? neighbors.get(focus) : null;
    const m = matchesRef.current;
    const vis = visibleIdsRef.current;
    const dimmed = (id: string) => {
      if (m && !m.has(id)) return true;
      if (focus && id !== focus && !(nb && nb.has(id))) return true;
      return false;
    };
    const t = timeRef.current;

    // edges
    const labelQueue: { x: number; y: number; text: string; color: string; nx: number; ny: number }[] = [];
    edges.forEach((e, idx) => {
      if (!vis.has(e.source) || !vis.has(e.target)) return;
      const a = sim.get(e.source);
      const b = sim.get(e.target);
      if (!a || !b) return;
      const active = !!focus && (e.source === focus || e.target === focus);
      const faded = (!!focus && !active) || (!!m && !(m.has(e.source) || m.has(e.target)));
      const ta = byId.get(e.source)!;
      const col = colorOf(ta.type);
      const sw = 0.8 + (e.strength || 1) * 0.55;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      if (active) {
        ctx.strokeStyle = hexA(col, dark ? 0.95 : 0.85);
        ctx.lineWidth = sw + 1;
        ctx.shadowColor = hexA(col, 0.8);
        ctx.shadowBlur = 8;
      } else {
        ctx.strokeStyle = dark ? "rgba(148,163,184," + (faded ? 0.07 : 0.28) + ")" : "rgba(71,85,105," + (faded ? 0.08 : 0.3) + ")";
        ctx.lineWidth = sw;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;

      // energy particle flowing along the edge
      if (fxOn && !faded) {
        const p = ((t * 0.00018 + idx * 0.137) % 1 + 1) % 1;
        const px = a.x + (b.x - a.x) * p;
        const py = a.y + (b.y - a.y) * p;
        ctx.beginPath();
        ctx.fillStyle = active ? "#e0fcff" : hexA(col, dark ? 0.85 : 0.7);
        ctx.shadowColor = hexA(col, 0.9);
        ctx.shadowBlur = active ? 10 : 6;
        ctx.arc(px, py, active ? 2.6 : 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      if (active) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = -(b.y - a.y) / len;
        const ny = (b.x - a.x) / len;
        labelQueue.push({ x: mx, y: my, text: e.relation, color: col, nx, ny });
      }
    });

    // nodes
    const labelBoxes: { x: number; y: number; w: number; h: number }[] = [];
    for (const n of nodes) {
      const s = sim.get(n.id);
      if (s && visibleIdsRef.current.has(n.id)) {
        const r = radiusOf(n);
        labelBoxes.push({ x: s.x - r - 3, y: s.y - r - 3, w: 2 * r + 6, h: 2 * r + 6 });
      }
    }
    const fontPx = Math.max(11, Math.min(13, 12 / Math.sqrt(view.k)));
    ctx.font = "600 " + fontPx / Math.min(1, view.k) * Math.min(1, view.k) + "px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif";
    const fs = view.k < 1 ? fontPx / view.k : fontPx;
    ctx.font = "600 " + fs + "px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const ordered = nodes.filter((n) => vis.has(n.id)).sort((a, b) => (a.id === focus ? 1 : 0) - (b.id === focus ? 1 : 0));
    for (const n of ordered) {
      const s = sim.get(n.id);
      if (!s) continue;
      const r = radiusOf(n);
      s.r = r;
      const col = colorOf(n.type);
      const isSel = n.id === sel;
      const isFocusNb = !!focus && (n.id === focus || (nb && nb.has(n.id)));
      const dim = dimmed(n.id);
      ctx.globalAlpha = dim ? 0.18 : 1;

      // halo
      const halo = ctx.createRadialGradient(s.x, s.y, r * 0.4, s.x, s.y, r * (isSel ? 3.2 : 2.3));
      halo.addColorStop(0, hexA(col, dark ? 0.55 : 0.35));
      halo.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * (isSel ? 3.2 : 2.3), 0, Math.PI * 2);
      ctx.fill();

      // outer ring
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 4, 0, Math.PI * 2);
      ctx.strokeStyle = hexA(col, isSel ? 0.95 : 0.45);
      ctx.lineWidth = isSel ? 2 : 1;
      if (n.type === "note") ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (isSel && fxOn) {
        const pulse = (t % 1600) / 1600;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r + 5 + pulse * 14, 0, Math.PI * 2);
        ctx.strokeStyle = hexA(col, 0.7 * (1 - pulse));
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // body
      const body = ctx.createRadialGradient(s.x - r * 0.35, s.y - r * 0.35, r * 0.1, s.x, s.y, r);
      body.addColorStop(0, dark ? "#f8fafc" : "#ffffff");
      body.addColorStop(0.25, col);
      body.addColorStop(1, hexA(col, 0.75));
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fillStyle = body;
      ctx.shadowColor = hexA(col, 0.9);
      ctx.shadowBlur = dark ? 10 : 4;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.9)";
      ctx.stroke();

      // label with simple overlap avoidance
      const text = n.short || n.label;
      const tw = ctx.measureText(text).width;
      const lh = fs + 4;
      const cands = [
        { cx: s.x, ly: s.y + r + 7 },
        { cx: s.x, ly: s.y - r - 7 - lh + 2 },
        { cx: s.x, ly: s.y + r + 7 + lh },
        { cx: s.x + r + tw / 2 + 8, ly: s.y - lh / 2 },
        { cx: s.x - r - tw / 2 - 8, ly: s.y - lh / 2 },
        { cx: s.x, ly: s.y - r - 7 - 2 * lh + 2 },
      ];
      const more = [
        { cx: s.x + r + tw / 2 + 8, ly: s.y + r * 0.4 },
        { cx: s.x - r - tw / 2 - 8, ly: s.y + r * 0.4 },
        { cx: s.x + r + tw / 2 + 8, ly: s.y - r * 0.4 - lh },
        { cx: s.x - r - tw / 2 - 8, ly: s.y - r * 0.4 - lh },
        { cx: s.x, ly: s.y + r + 7 + 2 * lh },
      ];
      const all = cands.concat(more);
      const vx0 = -view.x / view.k + 4 / view.k;
      const vx1 = (w - view.x) / view.k - 4 / view.k;
      const vy0 = -view.y / view.k + 4 / view.k;
      const vy1 = (h - view.y) / view.k - 4 / view.k;
      let chosen = all[0];
      let bestScore = Infinity;
      for (const cd of all) {
        const box = { x: cd.cx - tw / 2 - 3, y: cd.ly - 1, w: tw + 6, h: lh };
        let overlap = 0;
        for (const b of labelBoxes) {
          const ox = Math.min(box.x + box.w, b.x + b.w) - Math.max(box.x, b.x);
          const oy = Math.min(box.y + box.h, b.y + b.h) - Math.max(box.y, b.y);
          if (ox > 0 && oy > 0) overlap += ox * oy;
        }
        const out = box.x < vx0 || box.x + box.w > vx1 || box.y < vy0 || box.y + box.h > vy1;
        const score = overlap + (out ? 1e6 : 0);
        if (score < bestScore) {
          bestScore = score;
          chosen = cd;
          if (score === 0) break;
        }
      }
      const ly = chosen.ly;
      const lx = chosen.cx;
      labelBoxes.push({ x: lx - tw / 2 - 3, y: ly - 1, w: tw + 6, h: lh });
      const pad = 3;
      ctx.fillStyle = dark ? "rgba(7,11,20,0.72)" : "rgba(255,255,255,0.82)";
      ctx.beginPath();
      const bx = lx - tw / 2 - pad;
      const by = ly - 1;
      const bw = tw + pad * 2;
      const bh = lh;
      const rr = 4;
      ctx.moveTo(bx + rr, by);
      ctx.arcTo(bx + bw, by, bx + bw, by + bh, rr);
      ctx.arcTo(bx + bw, by + bh, bx, by + bh, rr);
      ctx.arcTo(bx, by + bh, bx, by, rr);
      ctx.arcTo(bx, by, bx + bw, by, rr);
      ctx.fill();
      ctx.fillStyle = dark ? (isFocusNb || !focus ? "#e6edf7" : "#cbd5e1") : "#0f172a";
      if (isSel) ctx.fillStyle = dark ? "#ffffff" : "#020617";
      ctx.fillText(text, lx, ly + 1);
      ctx.globalAlpha = 1;
    }

    // relation labels on highlighted edges (drawn last, on top)
    ctx.font = "600 " + (view.k < 1 ? 11 / view.k : 11) + "px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif";
    const placedRel: { x: number; y: number; w: number; h: number }[] = [];
    for (const l of labelQueue) {
      const tw = ctx.measureText(l.text).width;
      const hh = 16;
      let cx = l.x;
      let cy = l.y;
      let best = Infinity;
      for (const off of [0, 16, -16, 30, -30, 46, -46, 62, -62]) {
        const tx = l.x + l.nx * off;
        const ty = l.y + l.ny * off;
        const box = { x: tx - tw / 2 - 6, y: ty - hh / 2, w: tw + 12, h: hh };
        let overlap = 0;
        for (const b of placedRel.concat(labelBoxes)) {
          const ox = Math.min(box.x + box.w, b.x + b.w) - Math.max(box.x, b.x);
          const oy = Math.min(box.y + box.h, b.y + b.h) - Math.max(box.y, b.y);
          if (ox > 0 && oy > 0) overlap += ox * oy;
        }
        const score = overlap + Math.abs(off) * 0.4;
        if (score < best) {
          best = score;
          cx = tx;
          cy = ty;
          if (overlap === 0) break;
        }
      }
      placedRel.push({ x: cx - tw / 2 - 6, y: cy - hh / 2, w: tw + 12, h: hh });
      l.x = cx;
      l.y = cy;
      ctx.fillStyle = dark ? "rgba(7,11,20,0.9)" : "rgba(255,255,255,0.95)";
      ctx.strokeStyle = hexA(l.color, 0.7);
      ctx.lineWidth = 1;
      const x = l.x - tw / 2 - 6;
      const y = l.y - hh / 2;
      ctx.beginPath();
      ctx.rect(x, y, tw + 12, hh);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = dark ? "#e6edf7" : "#0f172a";
      ctx.textBaseline = "middle";
      ctx.fillText(l.text, l.x, l.y + 0.5);
      ctx.textBaseline = "top";
    }
    ctx.restore();
    // screen-space positions for automated checks / debugging
    const pos: Record<string, [number, number]> = {};
    for (const n of nodes) {
      const s = sim.get(n.id);
      if (s && vis.has(n.id)) pos[n.id] = [Math.round(view.x + s.x * view.k), Math.round(view.y + s.y * view.k)];
    }
    canvas.dataset.positions = JSON.stringify(pos);
    canvas.dataset.selected = sel || "";
  }, [edges, nodes, byId, neighbors, colorOf, radiusOf, dark, fxOn]);

  const fit = useCallback(
    (onlyVisible = true) => {
      const sim = simRef.current;
      const { w, h } = sizeRef.current;
      if (!w || !h) return;
      const pts = nodes.filter((n) => !onlyVisible || visibleIdsRef.current.has(n.id)).map((n) => sim.get(n.id)).filter(Boolean) as Sim[];
      if (!pts.length) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
      }
      // keep room for labels in screen pixels, so edge labels are never clipped
      const padX = w < 600 ? 62 : 84;
      const padTop = 34;
      const padBot = 46;
      const k = Math.max(0.3, Math.min(1.6, Math.min((w - padX * 2) / Math.max(1, maxX - minX), (h - padTop - padBot) / Math.max(1, maxY - minY))));
      viewRef.current = { k, x: w / 2 - ((minX + maxX) / 2) * k, y: padTop + (h - padTop - padBot) / 2 - ((minY + maxY) / 2) * k };
    },
    [nodes],
  );

  const loop = useCallback(
    (ts: number) => {
      timeRef.current = ts;
      if (alphaRef.current > 0.01) {
        if (fxOn) step();
        else {
          // Settle offscreen in a bounded pass for reduced motion.
          for (let i = 0; i < 40 && alphaRef.current > 0.01; i++) step();
          alphaRef.current = 0;
        }
        if (!userMovedView.current) fit();
        if (alphaRef.current <= 0.01 && !fittedOnce.current) fittedOnce.current = true;
      }
      draw();
      const animating = fxOn && !document.hidden;
      if (alphaRef.current > 0.01 || animating) {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        runningRef.current = false;
      }
    },
    [step, draw, fit, fxOn],
  );

  const kick = useCallback(() => {
    if (runningRef.current) return;
    runningRef.current = true;
    rafRef.current = requestAnimationFrame(loop);
  }, [loop]);

  useEffect(() => {
    kick();
    return () => {
      cancelAnimationFrame(rafRef.current);
      runningRef.current = false;
    };
  }, [kick]);

  useEffect(() => {
    kick();
  }, [selected, hover, hidden, filter, dark, fxOn, kick]);

  /* resize */
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ro = new ResizeObserver(() => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = rect.width + "px";
      canvas.style.height = rect.height + "px";
      if (!userMovedView.current) fit();
      kick();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [fit, kick]);

  /* focus from outside (cmdk) */
  useEffect(() => {
    if (!focusId || !byId.has(focusId)) return;
    setSelected(focusId);
    const n = byId.get(focusId)!;
    setHidden((h) => (h[n.type] ? { ...h, [n.type]: false } : h));
    window.setTimeout(() => centerOn(focusId), 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, focusNonce]);

  const centerOn = useCallback(
    (id: string) => {
      const s = simRef.current.get(id);
      const { w, h } = sizeRef.current;
      if (!s || !w) return;
      const k = viewRef.current.k;
      viewRef.current = { k, x: w / 2 - s.x * k, y: h / 2 - s.y * k };
      kick();
    },
    [kick],
  );

  /* ---------- pointer interaction ---------- */
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const drag = useRef<{ kind: "node" | "pan" | null; id?: string; sx: number; sy: number; moved: boolean; vx: number; vy: number }>({ kind: null, sx: 0, sy: 0, moved: false, vx: 0, vy: 0 });
  const pinch = useRef<{ d: number; k: number } | null>(null);

  const toWorld = (cx: number, cy: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - rect.left - v.x) / v.k, y: (cy - rect.top - v.y) / v.k };
  };
  const hitTest = (cx: number, cy: number) => {
    const p = toWorld(cx, cy);
    let best: string | null = null;
    let bestD = Infinity;
    for (const n of nodes) {
      if (!visibleIdsRef.current.has(n.id)) continue;
      const s = simRef.current.get(n.id);
      if (!s) continue;
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      const tol = Math.max(s.r + 8, 18 / viewRef.current.k);
      if (d < tol && d < bestD) {
        best = n.id;
        bestD = d;
      }
    }
    return best;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    (e.target as HTMLCanvasElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), k: viewRef.current.k };
      drag.current.kind = null;
      return;
    }
    const id = hitTest(e.clientX, e.clientY);
    drag.current = { kind: id ? "node" : "pan", id: id || undefined, sx: e.clientX, sy: e.clientY, moved: false, vx: viewRef.current.x, vy: viewRef.current.y };
    if (id) {
      const s = simRef.current.get(id);
      if (s) s.fixed = true;
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = Array.from(pointers.current.values());
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = canvasRef.current!.getBoundingClientRect();
      zoomAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, (pinch.current.k * d) / pinch.current.d / viewRef.current.k);
      return;
    }
    const dg = drag.current;
    if (!dg.kind) {
      if (e.pointerType === "mouse") {
        const id = hitTest(e.clientX, e.clientY);
        if (id !== hoverRef.current) setHover(id);
        (e.target as HTMLCanvasElement).style.cursor = id ? "pointer" : "grab";
      }
      return;
    }
    const dx = e.clientX - dg.sx;
    const dy = e.clientY - dg.sy;
    if (Math.hypot(dx, dy) > 4) dg.moved = true;
    if (!dg.moved) return;
    if (dg.kind === "node" && dg.id) {
      const p = toWorld(e.clientX, e.clientY);
      const s = simRef.current.get(dg.id);
      if (s) {
        s.x = p.x;
        s.y = p.y;
        s.vx = 0;
        s.vy = 0;
      }
      alphaRef.current = Math.max(alphaRef.current, 0.25);
      kick();
    } else if (dg.kind === "pan") {
      userMovedView.current = true;
      viewRef.current = { ...viewRef.current, x: dg.vx + dx, y: dg.vy + dy };
      kick();
    }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    const dg = drag.current;
    if (dg.kind === "node" && dg.id) {
      const s = simRef.current.get(dg.id);
      if (s) s.fixed = false;
      if (!dg.moved) {
        const next = selectedRef.current === dg.id ? null : dg.id!;
        setSelected(next);
        if (next) window.setTimeout(() => keepVisible(next), 60);
      }
      alphaRef.current = Math.max(alphaRef.current, 0.15);
    } else if (dg.kind === "pan" && !dg.moved) {
      setSelected(null);
    }
    drag.current = { kind: null, sx: 0, sy: 0, moved: false, vx: 0, vy: 0 };
    kick();
  };

  const zoomAt = (px: number, py: number, factor: number) => {
    const v = viewRef.current;
    const k = Math.max(0.3, Math.min(3, v.k * factor));
    const f = k / v.k;
    userMovedView.current = true;
    viewRef.current = { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
    kick();
  };
  const onWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const prevent = (ev: WheelEvent) => ev.preventDefault();
    c.addEventListener("wheel", prevent, { passive: false });
    return () => c.removeEventListener("wheel", prevent);
  }, []);

  const zoomCenter = (factor: number) => zoomAt(sizeRef.current.w / 2, sizeRef.current.h / 2, factor);
  const reset = () => {
    userMovedView.current = false;
    for (const s of simRef.current.values()) s.fixed = false;
    alphaRef.current = 0.6;
    fit();
    kick();
  };


  const keepVisible = useCallback((id: string) => {
    const s = simRef.current.get(id);
    const { w, h } = sizeRef.current;
    if (!s || !w) return;
    const v = viewRef.current;
    const sx = v.x + s.x * v.k;
    const sy = v.y + s.y * v.k;
    const mx = Math.min(96, w * 0.28);
    const my = 56;
    let dx = 0;
    let dy = 0;
    if (sx < mx) dx = mx - sx;
    else if (sx > w - mx) dx = w - mx - sx;
    if (sy < my) dy = my - sy;
    else if (sy > h - my) dy = h - my - sy;
    if (dx || dy) {
      userMovedView.current = true;
      viewRef.current = { ...v, x: v.x + dx, y: v.y + dy };
      kick();
    }
  }, [kick]);

  const selectNode = (id: string) => {
    setSelected(id);
    centerOn(id);
  };

  useEffect(() => {
    const id = selectedRef.current;
    if (!id) return;
    const t = window.setTimeout(() => keepVisible(id), 120);
    return () => window.clearTimeout(t);
  }, [selected, keepVisible]);

  const selNode = selected ? byId.get(selected) : null;
  const selLinks = useMemo(() => {
    if (!selected) return [];
    return edges
      .filter((e) => e.source === selected || e.target === selected)
      .map((e) => {
        const out = e.source === selected;
        const other = byId.get(out ? e.target : e.source)!;
        return { e, out, other };
      })
      .filter((x) => !!x.other);
  }, [selected, edges, byId]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const n of nodes) c[n.type] = (c[n.type] || 0) + 1;
    return c;
  }, [nodes]);

  if (!nodes.length) {
    return <div className="empty">{tr("还没有图谱数据。请先生成 graph.json，再运行 python radar_cli.py render。", "No graph yet. Create graph.json and run python radar_cli.py render.")}</div>;
  }

  return (
    <div className="graph-shell" data-graph>
      <div className="graph-toolbar" data-graph-toolbar>
        <div className="graph-chips" role="group" aria-label={tr("节点类型筛选", "Filter node types")}>
          {TYPE_ORDER.map((t) => (
            <button
              key={t}
              type="button"
              className={"gchip t-" + t + (hidden[t] ? " off" : "")}
              aria-pressed={!hidden[t]}
              data-type-chip={t}
              onClick={() => {
                setHidden((h) => ({ ...h, [t]: !h[t] }));
                alphaRef.current = Math.max(alphaRef.current, 0.5);
                userMovedView.current = false;
              }}
            >
              <i style={{ background: colorOf(t) }} />
              {TYPE_META[t].label}
              <small>{counts[t] || 0}</small>
            </button>
          ))}
        </div>
        <div className="graph-tools">
          <input
            className="graph-filter"
            type="search"
            placeholder={tr("过滤节点，如 商汤、GEO", "Search nodes")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={tr("过滤图谱节点", "Filter graph nodes")}
            data-graph-filter
          />
          <div className="graph-zoom">
            <button type="button" className="btn xs" onClick={() => zoomCenter(1.25)} aria-label={tr("放大", "Zoom in")} data-zoom-in>＋</button>
            <button type="button" className="btn xs" onClick={() => zoomCenter(1 / 1.25)} aria-label={tr("缩小", "Zoom out")} data-zoom-out>－</button>
            <button type="button" className="btn xs" onClick={reset} data-zoom-reset>{tr("居中重置", "Reset")}</button>
          </div>
        </div>
      </div>

      <div className={"graph-body" + (selNode ? " has-detail" : "")}>
        <div className="graph-stage" ref={wrapRef} data-graph-stage>
          <canvas
            ref={canvasRef}
            data-graph-canvas
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => setHover(null)}
            onWheel={onWheel}
          />
          <div className="graph-hint">{tr("拖动节点调整 · 拖空白平移 · 滚轮/双指缩放 · 点节点看关联", "Drag nodes or pan the canvas · Pinch or scroll to zoom · Select a node for connections")}</div>
          <div className="graph-legend" aria-hidden="true">
            {TYPE_ORDER.map((t) => (
              <span key={t}><i style={{ background: colorOf(t), boxShadow: "0 0 8px " + colorOf(t) }} />{TYPE_META[t].label}</span>
            ))}
          </div>
          {!selNode && <div className="graph-stats">{visibleIds.size} {tr("个节点", "nodes")} · {edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)).length} {tr("条关系", "links")}</div>}
        </div>

        {selNode && (
          <aside className="graph-detail" data-graph-detail={selNode.id} key={selNode.id}>
            <div className="gd-head">
              <span className={"gd-type t-" + selNode.type} style={{ color: colorOf(selNode.type), borderColor: hexA(colorOf(selNode.type), 0.5) }}>
                <i style={{ background: colorOf(selNode.type) }} />
                {TYPE_META[selNode.type].label}
              </span>
              {selNode.cardId && <span className="gd-cardid">{selNode.cardId}{selNode.score != null ? " · " + selNode.score + tr(" 分", " pts") : ""}{selNode.tier ? " · " + labelFor(selNode.tier) : ""}</span>}
              {selNode.date && <span className="gd-date">{selNode.date} {tr("记录", "recorded")}</span>}
              {selNode.private && <span className="gd-private">{tr("私密", "Private")}</span>}
              <button type="button" className="gd-close" onClick={() => setSelected(null)} aria-label={tr("关闭详情", "Close details")}>✕</button>
            </div>
            <h2 className="gd-title">{selNode.label}</h2>
            {selNode.summary && <p className="gd-summary">{selNode.summary}</p>}
            {selNode.points && selNode.points.length > 0 && (
              <ul className="gd-points">
                {selNode.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
            <div className="gd-actions">
              {selNode.cardId && (
                <button type="button" className="btn primary" data-open-card={selNode.cardId} onClick={() => onOpenCard(selNode.cardId!)}>
                  {tr("查看完整机会卡", "Open opportunity")} →
                </button>
              )}
              {safeUrl(selNode.url) && (
                <a className="btn link" href={safeUrl(selNode.url)} target="_blank" rel="noopener noreferrer">
                  {tr("来源链接", "Source")} ↗
                </a>
              )}
            </div>
            <div className="gd-links-title">{tr("关联链路", "Connections")} · {selLinks.length}</div>
            <ul className="gd-links">
              {selLinks.map(({ e, out, other }) => (
                <li key={e.source + "->" + e.target + e.relation}>
                  <span className="gd-rel">{out ? "" : "← "}{e.relation}{out ? " →" : ""}</span>
                  <button type="button" className="gd-jump" data-jump-node={other.id} onClick={() => selectNode(other.id)}>
                    <i style={{ background: colorOf(other.type) }} />
                    {other.short || other.label}
                  </button>
                  {e.note && <span className="gd-note">{e.note}</span>}
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>
      <span hidden data-force={force.length} />
    </div>
  );
}
