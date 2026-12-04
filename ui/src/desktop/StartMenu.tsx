import { useEffect, useMemo, useRef, useState } from "react";
import type { OsFile } from "../api";
import { Glyph, Icon, iconOf } from "./icons";
import { Round } from "./tools";

export interface Tool { id: string; title: string; icon: string; about: string }
export interface Power { label: string; act: () => void; line?: boolean }
interface Props {
  files: OsFile[]; tools: Tool[]; pinned: string[]; recent: string[]; power: Power[];
  open: (f: OsFile) => void; tool: (id: string) => void; pin: (path: string) => void; close: () => void;
}

const GROUPS: [string, string][] = [["/PROGRAMS/EDITORS/", "Editors"], ["/PROGRAMS/GAMES/", "Games"], ["/PROGRAMS/UTILITIES/", "Utilities"], ["/SYSTEM/", "Utilities"],
  ["/PROGRAMS/DEMOS/", "Laboratory"], ["/PROGRAMS/CLASSIC/", "Classic programs"], ["/PROGRAMS/", "Your programs"]];
const groupOf = (path: string) => GROUPS.find(([p]) => path.startsWith(p))?.[1] ?? "Other";

export function StartMenu({ files, tools, pinned, recent, power, open, tool, pin, close }: Props) {
  const [search, setSearch] = useState(""), [all, setAll] = useState(false), [off, setOff] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const programs = useMemo(() => files.filter((f) => f.kind === 2), [files]);
  const go = (f: OsFile) => { close(); open(f); };

  useEffect(() => {
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.(".start-button")) close(); };
    addEventListener("pointerdown", away, true);
    return () => removeEventListener("pointerdown", away, true);
  }, []);

  const words = search.trim().toLowerCase();
  // Titles that begin with the words come first, and the programs of the first V16 computer last.
  const rank = (key: string, title: string) => (key.startsWith("/PROGRAMS/CLASSIC/") ? 4 : 0) + (title.toLowerCase().startsWith(words) ? 0 : title.toLowerCase().includes(words) ? 1 : 2);
  const found = words ? [
    ...programs.filter((f) => `${f.title} ${f.name} ${f.info?.about}`.toLowerCase().includes(words)).map((f) => ({ key: f.path, icon: iconOf(f), title: f.title ?? f.name, about: f.info?.about || f.path, act: () => go(f) })),
    ...tools.filter((t) => `${t.title} ${t.about}`.toLowerCase().includes(words)).map((t) => ({ key: t.id, icon: t.icon, title: t.title, about: t.about, act: () => { close(); tool(t.id); } })),
    ...files.filter((f) => f.kind > 2 && f.path.toLowerCase().includes(words)).map((f) => ({ key: f.path, icon: iconOf(f), title: f.name, about: f.path, act: () => go(f) })),
  ].sort((a, b) => rank(a.key, a.title) - rank(b.key, b.title)).slice(0, 9) : [];

  const tile = (f: OsFile) => (
    <li key={f.path}><button onClick={() => go(f)} title={f.info?.about} onContextMenu={(e) => { e.preventDefault(); pin(f.path); }}><Icon name={iconOf(f)} size={36} /><span>{f.title ?? f.name}</span></button></li>
  );
  const key = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = [...box.current!.querySelectorAll<HTMLElement>("input, .start-body button, .start-body [tabindex]")], i = list.indexOf(document.activeElement as HTMLElement);
    list[Math.max(0, Math.min(list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  };

  return (
    <div className="start" ref={box} role="dialog" aria-label="Start" onKeyDown={key}>
      <label className="search"><Glyph name="search" />
        <input autoFocus value={search} placeholder="Search programs and files" aria-label="Search" onChange={(e) => setSearch(e.target.value)}
               onKeyDown={(e) => { if (e.key === "Enter" && found[0]) found[0].act(); }} />
      </label>
      <div className="start-body">
        {words ? (
          <ul className="hits">
            {found.map((h) => <li key={h.key}><button onClick={h.act}><Icon name={h.icon} size={28} /><span><b>{h.title}</b><small>{h.about}</small></span></button></li>)}
            {!found.length && <li className="quiet">Nothing on the V16 disk has this name.</li>}
          </ul>
        ) : all ? (
          <>
            <header><h3>All programs</h3><button onClick={() => setAll(false)}>Back</button></header>
            {[...new Set(programs.map((f) => groupOf(f.path)))].sort().map((g) => (
              <section key={g}><h4>{g}</h4><ul className="hits two">{programs.filter((f) => groupOf(f.path) === g).map((f) => (
                <li key={f.path}><button onClick={() => go(f)} onContextMenu={(e) => { e.preventDefault(); pin(f.path); }}><Icon name={iconOf(f)} size={26} /><span><b>{f.title}</b><small>{f.info?.about || f.path}</small></span></button></li>
              ))}</ul></section>
            ))}
          </>
        ) : (
          <>
            <header><h3>Pinned</h3><button onClick={() => setAll(true)}>All programs</button></header>
            <ul className="tiles">{pinned.map((p) => programs.find((f) => f.path === p)).filter((f) => f !== undefined).map(tile)}</ul>
            <header><h3>Around the V16</h3></header>
            <ul className="tiles">{tools.map((t) => <li key={t.id}><button onClick={() => { close(); tool(t.id); }} title={t.about}><Icon name={t.icon} size={36} /><span>{t.title}</span></button></li>)}</ul>
            {recent.length > 0 && <><header><h3>Recent</h3></header>
              <ul className="hits two">{recent.map((p) => files.find((f) => f.path === p)).filter((f) => f !== undefined).slice(0, 6).map((f) => (
                <li key={f.path}><button onClick={() => go(f)}><Icon name={iconOf(f)} size={26} /><span><b>{f.title ?? f.name}</b><small>{f.path}</small></span></button></li>
              ))}</ul></>}
          </>
        )}
      </div>
      <footer>
        <span className="quiet">Right-click a program to pin it</span>
        <div className="power">
          {off && <div className="menu up" role="menu">{power.map((p) => <button key={p.label} role="menuitem" className={p.line ? "line" : ""} onClick={() => { close(); p.act(); }}>{p.label}</button>)}</div>}
          <Round glyph="power" label="Power" act={() => setOff(!off)} on={off} />
        </div>
      </footer>
    </div>
  );
}
