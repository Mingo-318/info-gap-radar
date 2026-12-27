import { useEffect, useRef } from "react";
import type { Card } from "./types";

/* Fixed background: drifting aurora blobs (CSS) + lightweight floating particles (canvas). */
export function Backdrop({ active, dark }: { active: boolean; dark: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !active) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let w = 0;
    let h = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const mobile = w < 600;
    const count = mobile ? 26 : 34;
    const colors = dark ? ["34,211,238", "129,140,248", "232,121,249"] : ["8,145,178", "99,102,241", "168,85,247"];
    const ps = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 0.6 + Math.random() * 1.6,
      vx: (Math.random() - 0.5) * 0.12,
      vy: -0.05 - Math.random() * 0.16,
      a: 0.25 + Math.random() * 0.5,
      ph: Math.random() * Math.PI * 2,
      c: colors[i % colors.length],
    }));
    let raf = 0;
    let last = 0;
    let running = true;
    const frame = (t: number) => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (t - last < 33) return; // ~30fps is plenty for ambient particles
      const dt = Math.min(64, t - last || 33) / 16.7;
      last = t;
      ctx.clearRect(0, 0, w, h);
      for (const p of ps) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.ph += 0.02 * dt;
        if (p.y < -4) {
          p.y = h + 4;
          p.x = Math.random() * w;
        }
        if (p.x < -4) p.x = w + 4;
        if (p.x > w + 4) p.x = -4;
        const alpha = p.a * (0.6 + 0.4 * Math.sin(p.ph));
        ctx.beginPath();
        ctx.fillStyle = "rgba(" + p.c + "," + alpha.toFixed(3) + ")";
        ctx.shadowColor = "rgba(" + p.c + ",.8)";
        ctx.shadowBlur = 6;
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const onVis = () => {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
      } else if (!running) {
        running = true;
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    raf = requestAnimationFrame(frame);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVis);
      ctx.clearRect(0, 0, w, h);
    };
  }, [active, dark]);

  return (
    <div className="backdrop" aria-hidden="true" data-backdrop>
      <span className="aurora a1" />
      <span className="aurora a2" />
      <span className="aurora a3" />
      <canvas ref={ref} className="particles" data-particles />
      <span className="vignette" />
    </div>
  );
}

/* Live radar scanner: rings, ticks, rotating conic beam, blips that light up as the beam passes. */
export function RadarScope({ cards, active }: { cards: Card[]; active: boolean }) {
  const period = 4; // seconds per revolution
  const n = Math.max(cards.length, 1);
  const blips = cards.map((c, i) => {
    // deterministic pseudo-random placement, spread by index angle
    const seed = (i * 137.5 + 23) % 360;
    const angle = (i * 360) / n + ((seed % 37) - 18);
    const radius = 26 + ((i * 29 + Math.round(c.score)) % 52); // 26..78 % of radius
    const rad = ((angle - 90) * Math.PI) / 180;
    const x = 50 + Math.cos(rad) * radius * 0.5;
    const y = 50 + Math.sin(rad) * radius * 0.5;
    const norm = ((angle % 360) + 360) % 360;
    const delay = (norm / 360) * period - period; // negative delay keeps phases in sync
    const priority = c.score >= 80 || c.tier === "优先提案";
    return { id: c.id, x, y, delay, priority, score: c.score };
  });
  const ticks = Array.from({ length: 36 }, (_, i) => i * 10);

  return (
    <div className={"scope" + (active ? "" : " still")} data-radar-scope aria-hidden="true">
      <svg viewBox="0 0 200 200" className="scope-grid">
        <defs>
          <radialGradient id="scopeBg" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--scope-core)" />
            <stop offset="100%" stopColor="var(--scope-edge)" />
          </radialGradient>
        </defs>
        <circle cx="100" cy="100" r="96" fill="url(#scopeBg)" stroke="var(--scope-line)" strokeWidth="1.2" />
        <circle cx="100" cy="100" r="72" fill="none" stroke="var(--scope-line)" strokeWidth="0.8" strokeDasharray="2 4" />
        <circle cx="100" cy="100" r="48" fill="none" stroke="var(--scope-line)" strokeWidth="0.8" />
        <circle cx="100" cy="100" r="24" fill="none" stroke="var(--scope-line)" strokeWidth="0.8" strokeDasharray="1 3" />
        <line x1="4" y1="100" x2="196" y2="100" stroke="var(--scope-line)" strokeWidth="0.6" />
        <line x1="100" y1="4" x2="100" y2="196" stroke="var(--scope-line)" strokeWidth="0.6" />
        <g className="scope-ticks">
          {ticks.map((deg) => {
            const r1 = deg % 30 === 0 ? 86 : 90;
            const a = ((deg - 90) * Math.PI) / 180;
            return (
              <line
                key={deg}
                x1={100 + Math.cos(a) * r1}
                y1={100 + Math.sin(a) * r1}
                x2={100 + Math.cos(a) * 95}
                y2={100 + Math.sin(a) * 95}
                stroke="var(--scope-line)"
                strokeWidth={deg % 30 === 0 ? 1.4 : 0.7}
              />
            );
          })}
        </g>
      </svg>
      <span className="scope-beam" style={{ animationDuration: period + "s" }} />
      <span className="scope-ring-pulse" />
      {blips.map((b) => (
        <span
          key={b.id}
          className={"blip" + (b.priority ? " pri" : "")}
          data-blip={b.id}
          style={{ left: b.x + "%", top: b.y + "%", animationDuration: period + "s", animationDelay: b.delay + "s" }}
        />
      ))}
      <span className="scope-center" />
    </div>
  );
}

/* Neon ripple shockwave + status-coloured beam across the card/row. */
export function shock(id: string, status: string, origin?: { x: number; y: number }) {
  const host = document.getElementById("card-" + id);
  if (!host) return;
  const tone = status === "采用" ? "use" : status === "深入" ? "deep" : status === "跳过" ? "skip" : status === "保留" ? "keep" : "none";
  const root = document.documentElement;
  if (root.getAttribute("data-fx") === "off") return;
  const rect = host.getBoundingClientRect();
  const x = origin ? origin.x - rect.left : rect.width * 0.85;
  const y = origin ? origin.y - rect.top : 40;
  host.querySelectorAll(":scope > .shock, :scope > .beam-sweep").forEach((n) => n.remove());
  const wave = document.createElement("span");
  wave.className = "shock " + tone;
  wave.setAttribute("aria-hidden", "true");
  wave.style.left = x + "px";
  wave.style.top = y + "px";
  const beam = document.createElement("span");
  beam.className = "beam-sweep " + tone;
  beam.setAttribute("aria-hidden", "true");
  host.appendChild(wave);
  host.appendChild(beam);
  host.classList.remove("lit-deep", "lit-use", "lit-skip", "lit-keep", "lit-none");
  void host.offsetWidth;
  host.classList.add("lit-" + tone);
  window.setTimeout(() => {
    wave.remove();
    beam.remove();
    host.classList.remove("lit-" + tone);
  }, 1300);
}
