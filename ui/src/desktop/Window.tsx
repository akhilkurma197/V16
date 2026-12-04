// A window of the desktop. The laptop moves and sizes it; the V16 never knows where it is.
import { memo, useRef, useState, type ReactNode } from "react";
import { dockAt, dockPlace, keepInside, resized, type Dock, type Edge, type Place } from "./geometry";
import { Glyph, Icon } from "./icons";

export interface Win { id: string; place: Place; dock: Dock | null; hidden: boolean }
const EDGES: Edge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

interface Props {
  win: Win; z: number; active: boolean; area: { w: number; h: number };
  title: string; icon: string; note?: string;
  children: ReactNode;
  change: (id: string, change: Partial<Win>) => void;
  focus: () => void; close: () => void; minimise: () => void;
  menu: (e: React.MouseEvent) => void;
  settle?: (p: Place) => Place;                  // the best size near the one that was chosen
  buttons?: ReactNode;                           // more of them, left of the usual three
  immersed?: boolean;
}

export const Window = memo(function Window({ win, z, active, area, title, icon, note, children, change, focus, close, minimise, menu, settle, buttons, immersed }: Props) {
  const drag = useRef<{ x: number; y: number; from: Place; edge: Edge | null; moved: boolean } | null>(null);
  const [target, setTarget] = useState<Dock | null>(null);
  const bar = useRef<HTMLElement>(null);
  const place = win.dock ? dockPlace(win.dock, area) : win.place;

  const start = (e: React.PointerEvent, edge: Edge | null) => {
    if (e.button || (e.target as Element).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: place, edge, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved && win.dock && !d.edge) {                  // pulled off the edge it was docked to
      const w = win.place.w, part = (d.x - place.x) / place.w;
      d.from = { ...win.place, x: d.x - w * part, y: place.y };
    }
    d.moved = true;
    change(win.id, { dock: null, place: d.edge ? resized(d.from, d.edge, dx, dy) : keepInside({ ...d.from, x: d.from.x + dx, y: d.from.y + dy }, area) });
    if (!d.edge) {
      const desk = bar.current!.closest(".windows")!.getBoundingClientRect();
      setTarget(dockAt(e.clientX - desk.left, e.clientY - desk.top, area));
    }
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    setTarget(null);
    if (!d?.moved) return;
    if (target) change(win.id, { dock: target, place: d.from });
    else if (d.edge && settle) change(win.id, { place: keepInside(settle(win.place), area) });
  };
  const handlers = (edge: Edge | null) => ({ onPointerDown: (e: React.PointerEvent) => start(e, edge), onPointerMove: move, onPointerUp: end, onPointerCancel: end });
  const full = win.dock === "full";

  return (
    <>
      {target && <div className="dock-target" style={{ ...box(dockPlace(target, area)), zIndex: z }} />}
      <section className={`window ${active ? "active" : ""} ${win.dock ? "docked" : ""} ${immersed ? "immersed" : ""}`} hidden={win.hidden} aria-label={title}
               style={immersed ? { zIndex: 5000 } : { ...box(place), zIndex: z }} onPointerDownCapture={focus} onFocusCapture={active ? undefined : focus}>
        <header ref={bar} {...handlers(null)} onDoubleClick={(e) => { if (!(e.target as Element).closest("button")) change(win.id, { dock: full ? null : "full" }); }}
                onContextMenu={menu}>
          <Icon name={icon} size={18} /><b>{title}</b>{note && <small>{note}</small>}
          <span className="window-buttons">
            {buttons}
            <button onClick={minimise} title="Minimise" aria-label={`Minimise ${title}`}><Glyph name="min" /></button>
            <button onClick={() => change(win.id, { dock: full ? null : "full" })} title={full ? "Restore" : "Maximise"} aria-label={`${full ? "Restore" : "Maximise"} ${title}`}><Glyph name={full ? "restore" : "max"} /></button>
            <button className="close" onClick={close} title="Close" aria-label={`Close ${title}`}><Glyph name="close" /></button>
          </span>
        </header>
        <div className="window-body">{children}</div>
        {!win.dock && !immersed && EDGES.map((edge) => <i key={edge} className={`edge ${edge}`} {...handlers(edge)} />)}
      </section>
    </>
  );
});

const box = (p: Place) => ({ left: p.x, top: p.y, width: p.w, height: p.h });
