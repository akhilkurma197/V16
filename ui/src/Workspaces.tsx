// The two ways into the one machine.
import type { ReactNode } from "react";

export type Workspace = "lab" | "computer";

const CHIP = (
  <svg viewBox="0 0 28 28" aria-hidden="true">
    <rect x="7" y="7" width="14" height="14" /><path d="M11 11h6v6h-6z M11 7V3 M17 7V3 M11 25v-4 M17 25v-4 M7 11H3 M7 17H3 M25 11h-4 M25 17h-4" />
  </svg>
);
const MONITOR = (
  <svg viewBox="0 0 28 28" aria-hidden="true">
    <rect x="3" y="4" width="22" height="15" /><path d="M6 7h16v9H6z M14 19v4 M9 24h10 M9 10l2 1.5L9 13 M13 13h3" />
  </svg>
);

const TABS: { id: Workspace; name: string; about: string; tag: string; icon: ReactNode }[] = [
  { id: "lab", name: "CPU LAB", about: "Architecture · Logic · Debugging", tag: "Engineering", icon: CHIP },
  { id: "computer", name: "V16 COMPUTER", about: "Desktop · Applications · Devices", tag: "Computer", icon: MONITOR },
];

export function Workspaces({ shown, choose, online }: { shown: Workspace; choose: (w: Workspace) => void; online: boolean }) {
  return (
    <header className="spaces">
      <h1>V16</h1>
      <nav aria-label="Workspaces">
        {TABS.map((t) => (
          <button key={t.id} className={t.id} aria-current={shown === t.id ? "page" : undefined} onClick={() => choose(t.id)}>
            {t.icon}<span><b>{t.name}</b><small>{t.about}</small></span><em>{t.tag}</em>
          </button>
        ))}
      </nav>
      <p>One processor. One execution state.<br />Two ways to experience it.</p>
      <span className={online ? "online" : "online off"} role="status">{online ? "SYSTEM ONLINE" : "NOT CONNECTED"}</span>
    </header>
  );
}
