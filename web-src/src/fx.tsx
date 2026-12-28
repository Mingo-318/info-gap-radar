import { useEffect, useState } from "react";
import { tr } from "./i18n";

const paths = {
  radar: "M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12l8-8 M13 12a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  filter: "M3 7h4m6 0h8M3 17h9m6 0h3M13 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  focus: "M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

export function SearchHint({ motion }: { motion: boolean }) {
  const [index, setIndex] = useState(0);
  const hints = [tr("搜索机会", "Find cards"), tr("查找节点", "Find nodes"), tr("搜索命令", "Commands")];
  useEffect(() => {
    if (!motion) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % hints.length), 3600);
    return () => window.clearInterval(timer);
  }, [motion, hints.length]);
  return <span key={index}>{hints[motion ? index : 0]}</span>;
}
