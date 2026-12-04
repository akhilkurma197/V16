// Pictures behind the windows. All are computed here from a few numbers, and all use the accent colour.
import { memo } from "react";

const W = 1600, H = 900;
function random(seed: number) { return () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; }; }

/** Sheets of paper lying over each other. */
function Folds() {
  const sheets = Array.from({ length: 7 }, (_, i) => {
    const t = i / 6, y = 250 + t * 560, a = 190 - t * 110, s = i * 0.83;
    const at = (x: number) => y + a * Math.sin(x / 520 + s) + a * 0.35 * Math.sin(x / 190 + s * 2.1);
    let d = `M0 ${H}`;
    for (let x = 0; x <= W; x += 40) d += `L${x} ${at(x).toFixed(1)}`;
    return { d: `${d}L${W} ${H}Z`, t };
  });
  return (
    <>
      <defs>
        {sheets.map(({ t }, i) => (
          <linearGradient key={i} id={`fold${i}`} x1="0" y1="0" x2={i % 2 ? 1 : 0.25} y2="1">
            <stop className={i % 3 === 1 ? "wp-accent" : "wp-light"} stopOpacity={0.5 - t * 0.2} /><stop offset="0.600" className="wp-deep" stopOpacity="0.900" />
          </linearGradient>
        ))}
        <filter id="lift" x="-5%" y="-20%" width="110%" height="140%"><feDropShadow dx="0" dy="-10" stdDeviation="16" floodOpacity="0.280" /></filter>
      </defs>
      {sheets.map(({ d }, i) => <g key={i} filter="url(#lift)"><path className="wp-sheet" d={d} /><path d={d} fill={`url(#fold${i})`} /></g>)}
    </>
  );
}

/** Lines of equal height of an invented landscape. */
function Contours() {
  const paths: { d: string; main: boolean }[] = [];
  for (let k = 0; k < 34; k++) {
    let d = "";
    const r = 40 + k * 34;
    for (let i = 0; i <= 180; i++) {
      const a = i / 180 * Math.PI * 2;
      const q = r * (1 + 0.16 * Math.sin(2 * a + k * 0.07) + 0.09 * Math.sin(3 * a - k * 0.11 + 1) + 0.05 * Math.sin(5 * a + k * 0.2));
      d += `${i ? "L" : "M"}${(1060 + q * Math.cos(a) * 1.25).toFixed(1)} ${(420 + q * Math.sin(a)).toFixed(1)}`;
    }
    paths.push({ d, main: k % 5 === 0 });
  }
  return <g fill="none">{paths.map(({ d, main }, k) => <path key={k} d={d} className={main ? "wp-line-accent" : "wp-line"} strokeWidth={main ? 1.8 : 1} />)}</g>;
}

/** The floor plan of an imaginary chip. */
function Die() {
  const r = random(1616), cells: { x: number; y: number; w: number; h: number; c: number; lines: boolean }[] = [];
  const cut = (x: number, y: number, w: number, h: number, deep: number) => {
    if (deep > 2 && (w < 130 || h < 100 || r() < 0.16) || deep > 7 || w < 44 || h < 44) {
      cells.push({ x: x + 3, y: y + 3, w: w - 6, h: h - 6, c: r(), lines: r() < 0.45 });
      return;
    }
    const t = 0.3 + r() * 0.4;
    if (w * 0.8 > h) { cut(x, y, w * t, h, deep + 1); cut(x + w * t, y, w * (1 - t), h, deep + 1); }
    else { cut(x, y, w, h * t, deep + 1); cut(x, y + h * t, w, h * (1 - t), deep + 1); }
  };
  cut(0, 0, W, H, 0);
  return <>{cells.map((c, i) => (
    <g key={i}>
      <rect {...{ x: c.x, y: c.y, width: c.w, height: c.h }} className={c.c > 0.9 ? "wp-accent-fill" : c.c > 0.45 ? "wp-cell" : "wp-cell low"} rx="2" />
      {c.lines && Array.from({ length: Math.floor((c.w > c.h ? c.w : c.h) / 9) }, (_, k) => (c.w > c.h
        ? <path key={k} className="wp-line" d={`M${c.x + 5 + k * 9} ${c.y + 5}v${Math.max(0, c.h - 10)}`} />
        : <path key={k} className="wp-line" d={`M${c.x + 5} ${c.y + 5 + k * 9}h${Math.max(0, c.w - 10)}`} />))}
    </g>
  ))}</>;
}

export const WALLPAPERS: Record<string, () => React.ReactNode> = { Folds, Contours, Die, Plain: () => null };

export const Wallpaper = memo(function Wallpaper({ name }: { name: string }) {
  const Picture = WALLPAPERS[name] ?? Folds;
  return <svg className="wallpaper" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true"><Picture /></svg>;
});
