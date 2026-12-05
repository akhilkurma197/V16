// Icons of the desktop, drawn on a grid of 32. Each is a tile in one of a few colours with its own drawing.
import type { ReactNode } from "react";

const W = "#f4f5f7", D = "#1a1d24";
type Tile = [from: string, to: string];
const T: Record<string, Tile> = {
  slate: ["#566072", "#3a4252"], ink: ["#343a47", "#20242d"], blue: ["#5a96ee", "#3568c4"], sky: ["#58b6d8", "#2f83ad"], amber: ["#efb657", "#cf8530"],
  clay: ["#e0775c", "#b84a3b"], violet: ["#9280dc", "#6352b2"], rose: ["#d9789b", "#ab476f"], sand: ["#dccbab", "#b79e74"], paper: ["#f6f4ee", "#d9d6cb"], teal: ["#57b3a7", "#2f827a"],
};

/** Dots given as rows of characters, one unit each: # white, o dark, others from the palette. */
function Dots({ rows, at = [6, 6], size = 2, colours = {} }: { rows: string[]; at?: [number, number]; size?: number; colours?: Record<string, string> }) {
  const all: Record<string, string> = { "#": W, o: D, r: "#f0705a", y: "#f3cf5d", b: "#6fb0f5", p: "#df86c8", g: "#8fb573", c: "#74d2e2", ...colours };
  return <>{rows.flatMap((row, y) => [...row].map((c, x) => all[c] && <rect key={`${x} ${y}`} x={at[0] + x * size} y={at[1] + y * size} width={size + 0.04} height={size + 0.04} fill={all[c]} />))}</>;
}
const L = (d: string, width = 2, colour = W, fill = "none") => <path d={d} stroke={colour} strokeWidth={width} fill={fill} strokeLinecap="round" strokeLinejoin="round" />;

const ICONS: Record<string, [Tile, ReactNode]> = {
  terminal: [T.ink, <>{L("M8 10l5 5-5 5", 2.4)}{L("M16 21h8", 2.4, "#74b3f5")}</>],
  notes: [T.paper, <><path d="M6 4h20v5H6z" fill="#e3a94e" />{L("M10 13h12M10 17h12M10 21h7", 1.6, "#6b7280")}</>],
  calculator: [T.slate, <><rect x="7" y="6" width="18" height="6" rx="1" fill="#cfe3da" />{[0, 1, 2].flatMap((y) => [0, 1, 2, 3].map((x) => <rect key={`${x}${y}`} x={7 + x * 4.8} y={15 + y * 4} width="3.6" height="2.8" rx=".6" fill={x === 3 ? "#efb657" : W} />))}</>],
  paint: [T.paper, <><circle cx="11" cy="12" r="4.2" fill="#e0775c" /><circle cx="20" cy="11" r="4.2" fill="#5a96ee" /><circle cx="13" cy="20" r="4.2" fill="#efb657" />{L("M18 22l8-9", 2.8, "#3a4252")}</>],
  folder: [["#00000000", "#00000000"], <><path d="M2 8c0-1 .8-2 2-2h8l3 3h13c1 0 2 .9 2 2v2H2z" fill="#c98f35" /><path d="M2 12h28v13c0 1.200-.8 2-2 2H4c-1.200 0-2-.8-2-2z" fill="#efb95c" /><path d="M2 12h28v2H2z" fill="#f7cf85" /></>],
  clock: [T.paper, <><circle cx="16" cy="16" r="10" fill="#fff" stroke="#3a4252" strokeWidth="1.600" />{L("M16 10v6l4 3", 2, "#3a4252")}{L("M16 16l-5 4", 1, "#e0775c")}</>],
  sheet: [T.teal, <><rect x="6" y="7" width="20" height="18" rx="1" fill={W} /><path d="M6 7h20v4H6z" fill="#bfded8" />{L("M6 15.500h20M6 20h20M12.500 7v18M19 7v18", 1, "#62958d")}<rect x="12.500" y="15.500" width="6.500" height="4.500" fill="#57b3a7" /></>],
  cards: [T.sand, <><rect x="8" y="6" width="17" height="12" rx="1" fill="#fbf7ec" /><rect x="6" y="10" width="20" height="15" rx="1" fill="#fff" stroke="#a98f63" strokeWidth=".7" /><path d="M6 11h20v3H6z" fill="#e0775c" />{L("M9 18h9M9 21h13", 1.400, "#8b8475")}</>],
  music: [T.rose, <>{L("M12 22V9l11-2v13", 2)}<ellipse cx="9.500" cy="22" rx="3.200" ry="2.500" fill={W} /><ellipse cx="20.500" cy="20" rx="3.200" ry="2.500" fill={W} /></>],
  monitor: [T.ink, <>{L("M5 18h5l2-7 4 13 3-9 2 3h6", 2, "#74b3f5")}</>],
  devices: [T.slate, <><rect x="10" y="10" width="12" height="12" rx="1" fill={D} /><rect x="13" y="13" width="6" height="6" fill="#efb657" />{L("M13 10V6M19 10V6M13 26v-4M19 26v-4M10 13H6M10 19H6M26 13h-4M26 19h-4", 1.600)}</>],
  chip: [T.blue, <><rect x="9" y="9" width="14" height="14" rx="1.500" fill={W} /><rect x="12.500" y="12.500" width="7" height="7" fill="#3568c4" />{L("M12 9V5M16 9V5M20 9V5M12 27v-4M16 27v-4M20 27v-4M9 12H5M9 16H5M9 20H5M27 12h-4M27 16h-4M27 20h-4", 1.500)}</>],
  memory: [T.violet, <>{[0, 1, 2, 3].map((i) => <rect key={i} x="7" y={7 + i * 4.800} width="18" height="3.400" rx=".6" fill={W} opacity={1 - i * 0.2} />)}</>],
  keyboard: [T.slate, <><rect x="4" y="10" width="24" height="13" rx="2" fill={W} />{[0, 1].flatMap((y) => [0, 1, 2, 3, 4, 5].map((x) => <rect key={`${x}${y}`} x={6.500 + x * 3.300} y={12.500 + y * 3.200} width="2.200" height="2" fill="#566072" />))}<rect x="10" y="19" width="12" height="1.800" fill="#566072" /></>],
  arcade: [T.violet, <><path d="M9 12h14c4 0 5.500 12 2.500 12-2.500 0-3-4-5.500-4h-8c-2.500 0-3 4-5.500 4C3.500 24 5 12 9 12z" fill={W} />{L("M10 14.500v4M8 16.500h4", 1.700, "#6352b2")}<circle cx="20" cy="15" r="1.300" fill="#e0775c" /><circle cx="23" cy="17" r="1.300" fill="#5a96ee" /></>],
  settings: [T.slate, <><circle cx="16" cy="16" r="5" fill="none" stroke={W} strokeWidth="2.600" />{L("M16 6v3M16 23v3M6 16h3M23 16h3M9 9l2 2M21 21l2 2M23 9l-2 2M11 21l-2 2", 2.600)}</>],
  studio: [T.ink, <>{L("M11 9l-6 7 6 7M21 9l6 7-6 7", 2.200, "#74b3f5")}{L("M18 7l-4 18", 2, "#efb657")}</>],
  snapshot: [T.sky, <><circle cx="16" cy="17" r="8" fill="none" stroke={W} strokeWidth="2.200" />{L("M16 12v5l-4 2", 2)}{L("M8 8L5 12l5 1", 2)}</>],
  help: [T.blue, <>{L("M12 12c0-6 9-5 8 0-.5 2.500-4 3-4 6", 2.600)}<circle cx="16" cy="23" r="1.700" fill={W} /></>],
  text: [T.paper, <>{L("M9 9h14M9 13h14M9 17h14M9 21h9", 1.500, "#6b7280")}</>],
  picture: [T.paper, <><rect x="6" y="8" width="20" height="16" rx="1" fill="#a8d0ea" /><path d="M6 24l7-8 5 5 3-3 5 6z" fill="#5b7f68" /><circle cx="20" cy="12.500" r="2" fill="#f3cf5d" /></>],
  data: [T.paper, <Dots rows={["# ##", "## #", "# # ", "### "]} at={[10, 10]} size={3} colours={{ "#": "#6b7280" }} />],
  snake: [T.ink, <Dots rows={["          ", " bbbbb    ", "     b    ", "     bbb  ", "       b r", "  ccccbb  ", "  c       ", "  ccc     "]} at={[6, 7]} />],
  pong: [T.ink, <><rect x="6" y="9" width="2.500" height="9" fill={W} /><rect x="23.500" y="14" width="2.500" height="9" fill={W} />{L("M16 6v20", 1.200, "#6d7688")}<rect x="18" y="11" width="3" height="3" fill="#efb657" /></>],
  breakout: [T.ink, <Dots rows={["rr yy bb r", "rr yy bb r", "          ", "yy bb rr y", "          ", "     #    ", "          ", "  #####   "]} at={[6, 8]} />],
  maze: [T.slate, <Dots rows={["##########", "#  #     #", "## # ### #", "#    #   #", "# #### ###", "#  r #   #", "##########"]} at={[6, 9]} />],
  invaders: [T.ink, <Dots rows={["  #     #  ", "   #   #   ", "  #######  ", " ## ### ## ", "###########", "# ####### #", "# #     # #", "   ## ##   "]} at={[5, 8]} colours={{ "#": "#c7a8f0" }} />],
  blocks: [T.ink, <Dots rows={["   pp", "   pp", "b    ", "bbb y", "rr yy", "grr y"]} at={[8.500, 7]} size={3} />],
  mines: [T.slate, <><circle cx="16" cy="17" r="6" fill={D} />{L("M16 8v18M7 17h18M9.500 10.500l13 13M22.500 10.500l-13 13", 1.600, D)}<rect x="12.500" y="13.500" width="2.800" height="2.800" fill={W} /></>],
  tiles: [T.sand, <><rect x="5.500" y="9" width="10" height="14" rx="1" fill="#e08a55" /><rect x="16.500" y="9" width="10" height="14" rx="1" fill="#e9c45f" />{L("M9 14c0-2 4-2 3.500.5L9 19h4M19 13l-1 4h5M22 13v6", 1.500)}</>],
  lander: [T.ink, <><Dots rows={["  ##  ", " #oo# ", " #### ", "#    #", "  yy  "]} at={[10, 6]} />{L("M4 25l5-4 4 3h6l5-5 4 4", 1.600, "#9aa3b5")}</>],
  frog: [T.teal, <Dots rows={["#o    o#", " ###### ", "########", "# #### #", " ###### ", "##    ##"]} at={[8, 10]} colours={{ "#": "#d7ecb1" }} />],
  racing: [["#e2463a", "#9c231d"], <><path d="M3 20c0-2 2-3 5-3.500l4-4c1-.8 2-1 3-1h4c1.500 0 3 .6 4 1.800l2.500 3c2 .4 3.500 1.500 3.500 3.700v1H3z" fill={W} /><path d="M12 16l2-2.200c.5-.5 1-.6 1.600-.6h3c1 0 1.800.4 2.400 1.200l1.200 1.600z" fill="#7c1d18" /><circle cx="9" cy="21" r="3" fill={D} /><circle cx="23" cy="21" r="3" fill={D} />{L("M4 8h8M3 12h5", 1.500, "#ffffff99")}</>],
  asteroids: [T.ink, <>{L("M16 8l5 14-5-3-5 3z", 1.700)}{L("M22 6l4 1 1 4-4 1-2-3zM6 20l3-1 2 3-2 3-4-1z", 1.300, "#9aa3b5")}</>],
  muncher: [T.ink, <><path d="M14 16l8-6a10 10 0 1 0 0 12z" fill="#f3cf5d" /><circle cx="22" cy="16" r="1.500" fill={W} /><circle cx="26.500" cy="16" r="1.500" fill={W} /></>],
  chess: [T.blue, <><path d="M8 8h16v16H8z" fill="#20242d" />{[0, 1, 2, 3].flatMap((y) => [0, 1].map((x) => <path key={`${x}${y}`} d={`M${8 + x * 8 + (y % 2) * 4} ${8 + y * 4}h4v4h-4z`} fill="#4c566a" />))}<path d="M16 8v3M14.500 9.500h3M11.500 23.500h9l-1-3.500 2.500-5c.8-2.600-3.500-3.800-6-1.500-2.500-2.300-6.800-1.100-6 1.500l2.500 5z" fill="#f3f0e6" stroke="#f3f0e6" strokeWidth="1.400" strokeLinejoin="round" strokeLinecap="round" /></>],
  four: [T.blue, <>{[0, 1, 2].flatMap((y) => [0, 1, 2, 3].map((x) => <circle key={`${x}${y}`} cx={7.700 + x * 5.500} cy={10 + y * 6} r="2.200" fill={x + y === 3 ? "#f0705a" : x === 1 ? "#f3cf5d" : "#20242d"} />))}</>],
  physics: [T.sky, <>{L("M5 24C10 4 18 6 26 24", 1.600)}<circle cx="15" cy="9.500" r="3" fill="#efb657" />{L("M5 26h22", 1.400)}</>],
  algorithms: [T.violet, <>{[6, 14, 9, 18, 12, 4].map((h, i) => <rect key={i} x={6 + i * 3.500} y={25 - h} width="2.600" height={h} fill={i === 3 ? "#efb657" : W} />)}</>],
  bench: [T.clay, <>{L("M6 22a10 10 0 0 1 20 0", 2.400)}{L("M16 22l5-7", 2.400, "#20242d")}<circle cx="16" cy="22" r="2" fill="#20242d" /></>],
  disk: [T.slate, <><rect x="6" y="6" width="20" height="20" rx="1.500" fill={D} /><rect x="11" y="6" width="10" height="7" fill={W} /><rect x="9" y="16" width="14" height="10" fill="#e5e2d8" />{L("M12 19h8M12 22h6", 1.200, "#6b7280")}</>],
  calendar: [T.paper, <><path d="M5 6h22v6H5z" fill="#e0775c" />{[0, 1, 2].flatMap((y) => [0, 1, 2, 3].map((x) => <rect key={`${x}${y}`} x={7.500 + x * 4.500} y={15 + y * 4} width="2.800" height="2.400" fill={x + y === 3 ? "#e0775c" : "#9aa0ab"} />))}</>],
  link: [T.teal, <><rect x="4" y="9" width="10" height="8" rx="1" fill={W} /><rect x="18" y="9" width="10" height="8" rx="1" fill={W} />{L("M9 17v6h14v-6", 2, "#efb657")}</>],
  units: [T.amber, <>{L("M7 12h16l-4-4M25 20H9l4 4", 2.400)}</>],
  hex: [T.ink, <Dots rows={["## ## ##", "# ##  # ", "## ## ##", "#  # ###"]} at={[8, 10]} colours={{ "#": "#74b3f5" }} />],
  lights: [T.ink, <Dots rows={["yy yy", "yy yy", "     ", "yy ##", "yy ##"]} at={[8.500, 8.500]} size={3} colours={{ "#": "#4b5365" }} />],
  bounce: [T.slate, <><circle cx="20" cy="10" r="3.500" fill="#efb657" />{L("M5 25q4-14 8 0q3-10 6 0", 1.300)}</>],
  primes: [T.sand, <>{L("M9 12c0-3 5-3 4.500 0L9 18h5M18 10h5l-3 3.500c4 0 4 5 0 5-1 0-2-.5-2.500-1", 1.700, "#5a4b30")}</>],
  console: [T.ink, <><rect x="5" y="7" width="22" height="18" rx="1.500" fill="none" stroke="#9aa3b5" strokeWidth="1.500" />{L("M9 13l3 3-3 3", 1.800)}</>],
  app: [T.slate, <><rect x="7" y="8" width="18" height="16" rx="1.500" fill={W} /><path d="M7 8h18v4H7z" fill="#a7b0c0" /></>],
};
const BY_KIND: Record<number, string> = { 1: "folder", 2: "app", 3: "text", 4: "picture", 5: "data", 6: "sheet", 7: "cards", 8: "music" };

export function Icon({ name, size = 32 }: { name: string; size?: number }) {
  const known = ICONS[name] ? name : "app", [[from, to], drawing] = ICONS[known];
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs><linearGradient id={`tile-${known}`} x2="0" y2="1"><stop stopColor={from} /><stop offset="1" stopColor={to} /></linearGradient></defs>
      <rect x="1" y="1" width="30" height="30" rx="6.500" fill={`url(#tile-${known})`} />
      {drawing}
    </svg>
  );
}
export const iconOf = (f: { kind: number; info?: { icon: string } }) => f.info?.icon || BY_KIND[f.kind] || "app";

/** Small line drawings for buttons. */
const GLYPHS: Record<string, string> = {
  min: "M3 8h10", max: "M3.500 3.500h9v9h-9z", restore: "M3.500 5.500h7v7h-7zM5.500 5.500v-2h7v7h-2", close: "M3.500 3.500l9 9M12.500 3.500l-9 9",
  chip: "M5 5h6v6H5zM6.500 5V2.500M9.500 5V2.500M6.500 13.500V11M9.500 13.500V11M5 6.500H2.500M5 9.500H2.500M13.500 6.500H11M13.500 9.500H11",
  full: "M2.500 6V2.500H6M10 2.500h3.500V6M13.500 10v3.500H10M6 13.500H2.500V10", shrink: "M6 2.500V6H2.500M13.500 6H10V2.500M10 13.500V10h3.500M2.500 10H6v3.500",
  power: "M8 2v6M4.800 4.200a5 5 0 1 0 6.400 0", sound: "M2.500 6h2.500l3-2.500v9L5 10H2.500zM10.500 6a3 3 0 0 1 0 4M12.300 4a6 6 0 0 1 0 8", mute: "M2.500 6h2.500l3-2.500v9L5 10H2.500zM10.500 6l3 4M13.500 6l-3 4",
  pause: "M5.500 3v10M10.500 3v10", play: "M5 3l8 5-8 5z", back: "M3 8a5 5 0 1 1 1.500 3.600M3 4v4h4", search: "M7 2.500a4.500 4.500 0 1 0 .01 0M10.500 10.500L14 14", theatre: "M2 4h12v8H2z",
  more: "M3.500 8h.01M8 8h.01M12.500 8h.01", trash: "M3 4.500h10M6 4.500V3h4v1.500M4.500 4.500l.5 9h6l.5-9",
};
export function Glyph({ name }: { name: string }) {
  return <svg className="glyph" viewBox="0 0 16 16" aria-hidden="true"><path d={GLYPHS[name]} /></svg>;
}

/** The mark of the system: sixteen bits. */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      {Array.from({ length: 16 }, (_, i) => <rect key={i} x={(i % 4) * 4 + 0.4} y={(i >> 2) * 4 + 0.4} width="3.200" height="3.200" rx=".6" opacity={[1, .35, 0.35, 1, 1, .35, .35, 1, .35, 1, 1, .35, 0.35, 1, 1, .35][i]} />)}
    </svg>
  );
}
