// The inside of a program's window: its own dots, or a scene when the program uses the SCENE device.
import { Suspense, lazy, useRef, useSyncExternalStore, type ComponentProps } from "react";
import { frames } from "../computer/display";
import { AppScreen } from "./AppScreen";

const RaceScreen = lazy(() => import("../race/RaceScreen"));
const kind = () => frames.get()?.scene?.kind ?? 0;

export const useDriving = () => useSyncExternalStore(frames.subscribe, kind) === 1;

type Props = ComponentProps<typeof AppScreen> & { sound: number; immersed: boolean; immerse: () => void };
export function Display({ sound, immersed, immerse, ...p }: Props) {
  const now = useSyncExternalStore(frames.subscribe, () => { const f = frames.get(); return p.shown && f?.devices.surface === p.surface ? kind() : -1; });
  const last = useRef(0);                                  // a suspended program keeps the picture it had
  if (now >= 0) last.current = now;
  const own = <AppScreen {...p} />;
  return last.current === 1 ? <Suspense fallback={own}><RaceScreen surface={p.surface} shown={p.shown} active={p.active} machine={p.machine} sound={sound} immersed={immersed} immerse={immerse} /></Suspense> : own;
}
