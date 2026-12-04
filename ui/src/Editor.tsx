import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { setDiagnostics } from "@codemirror/lint";
import { EditorState, RangeSet, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration, EditorView, GutterMarker, drawSelection, gutter, highlightActiveLine, keymap, lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useRef } from "react";
import type { AsmError } from "./api";

const MNEMONICS =
  /^(NOP|HALT|INT|IRET|MOV|LOADI|LOAD|STORE|ADD|SUB|MUL|DIV|INC|DEC|NEG|MOD|AND|OR|XOR|NOT|SHL|SHR|CMP|JMP|JZ|JNZ|JC|JN|JO|JNC|PUSH|POP|CALL|RET)\b/i;

const language = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.match(/^;.*/)) return "comment";
    if (stream.match(/^"(\\.|[^"\\])*"?/) || stream.match(/^'(\\.|[^'\\])'/)) return "string";
    if (stream.match(/^\.[A-Za-z]+/)) return "meta";
    if (stream.match(/^[A-Za-z_]\w*(?=\s*:)/)) return "labelName";
    if (stream.match(/^(R[0-7]|SP)\b/i)) return "variableName";
    if (stream.match(MNEMONICS)) return "keyword";
    if (stream.match(/^(0x[0-9a-f]+|0b[01]+|\d+)\b/i)) return "number";
    if (stream.match(/^[A-Za-z_]\w*/)) return "labelName";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: ";" } },
});

const vcLanguage = StreamLanguage.define<{ block: boolean }>({
  startState: () => ({ block: false }),
  token(stream, state) {
    if (state.block) { if (stream.skipTo("*/")) { stream.match("*/"); state.block = false; } else stream.skipToEnd(); return "comment"; }
    if (stream.eatSpace()) return null;
    if (stream.match("//!")) { stream.skipToEnd(); return "meta"; }
    if (stream.match("//")) { stream.skipToEnd(); return "comment"; }
    if (stream.match("/*")) { state.block = true; return "comment"; }
    if (stream.match(/^"(\\.|[^"\\])*"?/) || stream.match(/^'(\\.|[^'\\])'/)) return "string";
    if (stream.match(/^(int|void|if|else|while|for|do|return|break|continue|use|const|asm)\b/)) return "keyword";
    if (stream.match(/^(0x[0-9a-f]+|0b[01]+|\d+)\b/i)) return "number";
    if (stream.match(/^[A-Z][A-Z0-9_]+\b/)) return "variableName";
    if (stream.match(/^[A-Za-z_]\w*(?=\s*\()/)) return "labelName";
    if (stream.match(/^[A-Za-z_]\w*/)) return null;
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "//" } },
});

const colours = HighlightStyle.define([
  { tag: tags.comment, color: "#82908a" },
  { tag: tags.keyword, color: "#7cc7ee", fontWeight: "700" },
  { tag: tags.variableName, color: "#ffc862" },
  { tag: tags.number, color: "#e6e8e2" },
  { tag: tags.string, color: "#b9d8a4" },
  { tag: tags.labelName, color: "#c9a0f5" },
  { tag: tags.meta, color: "#9aa5a3" },
]);

// Breakpoints live in the document, so they move with the lines they mark.
const toggleBreakpoint = StateEffect.define<number>();
const clearBreakpoints = StateEffect.define<null>();
const dot = new (class extends GutterMarker {
  toDOM() {
    const el = document.createElement("span");
    el.className = "breakpoint";
    return el;
  }
})();
const breakpoints = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(clearBreakpoints)) set = RangeSet.empty;
      if (!e.is(toggleBreakpoint)) continue;
      let found = false;
      set.between(e.value, e.value, () => { found = true; });
      set = found ? set.update({ filter: (from) => from !== e.value }) : set.update({ add: [dot.range(e.value)] });
    }
    return set;
  },
});

const setCurrent = StateEffect.define<number | null>();
const currentLine = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setCurrent))
        deco = e.value === null || e.value > tr.state.doc.lines
          ? Decoration.none
          : Decoration.set([Decoration.line({ class: "current-line" }).range(tr.state.doc.line(e.value).from)]);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function breakpointLines(state: EditorState): number[] {
  const lines = new Set<number>();
  state.field(breakpoints).between(0, state.doc.length, (from) => { lines.add(state.doc.lineAt(from).number); });
  return [...lines];
}

interface Props {
  source: string;
  errors: AsmError[];
  current: number | null;
  onChange: (source: string) => void;
  onBreakpoints: (lines: number[]) => void;
  fixed?: boolean;                     // can be read but not changed
  marks?: number[];                    // breakpoints at the start
  vc?: boolean;                        // the language is VC, not assembly, and has no breakpoints
}

export function Editor({ source, errors, current, onChange, onBreakpoints, fixed = false, marks = [], vc = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView>(null);
  const callbacks = useRef({ onChange, onBreakpoints });
  callbacks.current = { onChange, onBreakpoints };

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: source,
        extensions: [
          breakpoints, currentLine,
          vc ? [] : gutter({
            class: "breakpoint-gutter",
            markers: (v) => v.state.field(breakpoints),
            initialSpacer: () => dot,
            domEventHandlers: {
              mousedown(v, line) {
                v.dispatch({ effects: toggleBreakpoint.of(line.from) });
                return true;
              },
            },
          }),
          EditorView.theme({}, { dark: true }),
          lineNumbers(), history(), drawSelection(), highlightActiveLine(),
          vc ? vcLanguage : language, syntaxHighlighting(colours),
          EditorState.readOnly.of(fixed),
          EditorState.tabSize.of(vc ? 4 : 8),
          EditorView.contentAttributes.of({ "aria-label": vc ? "VC source" : "Assembly source" }),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) callbacks.current.onChange(u.state.doc.toString());
            if (u.docChanged || u.startState.field(breakpoints) !== u.state.field(breakpoints))
              callbacks.current.onBreakpoints(breakpointLines(u.state));
          }),
        ],
      }),
    });
    editor.current = view;
    view.dispatch({ effects: marks.filter((n) => n <= view.state.doc.lines).map((n) => toggleBreakpoint.of(view.state.doc.line(n).from)) });
    return () => view.destroy();
  }, []);

  useEffect(() => {
    const view = editor.current!;
    if (view.state.doc.toString() !== source)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: source },
        effects: clearBreakpoints.of(null),
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
  }, [source]);

  useEffect(() => {
    const view = editor.current!, doc = view.state.doc;
    view.dispatch(setDiagnostics(view.state, errors.filter((e) => e.line <= doc.lines).map((e) => {
      const line = doc.line(Math.max(1, e.line));
      const from = Math.min(line.from + e.start, line.to);
      return {
        from, to: Math.min(Math.max(from, line.from + e.end), line.to),
        severity: "error" as const, message: e.message,
      };
    })));
  }, [errors]);

  useEffect(() => {
    const view = editor.current!;
    const effects: StateEffect<unknown>[] = [setCurrent.of(current)];
    if (current !== null && current <= view.state.doc.lines)
      effects.push(EditorView.scrollIntoView(view.state.doc.line(current).from, { y: "nearest", yMargin: 40 }));
    view.dispatch({ effects });
  }, [current]);

  return <div className="editor" ref={host} />;
}
