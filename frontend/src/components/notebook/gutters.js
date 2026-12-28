import { RangeSetBuilder, StateField } from "@codemirror/state";
import {
  EditorView, GutterMarker, gutter, gutterLineClass, highlightActiveLine, highlightActiveLineGutter, lineNumbers,
} from "@codemirror/view";
import { codeFolding, foldEffect, foldedRanges, syntaxTree, unfoldEffect } from "@codemirror/language";
import { hold } from "@/components/notebook/reveal";

const HEADING = /^ATXHeading(\d)$/;

/* Номер строки у заголовка. Заголовок крупнее текста и с отступом сверху, а
   номер стоит на высоте обычной строки — он оказывался над заголовком.
   Ячейке номера даём класс уровня (is-h1…is-h6), и CSS опускает номер на
   первый ряд заголовка. */
class HeadingGutter extends GutterMarker {
  constructor(level) {
    super();
    this.elementClass = `is-h${level}`;
  }
  eq(other) { return other.elementClass === this.elementClass; }
}
const HEADING_GUTTER = [1, 2, 3, 4, 5, 6].map((level) => new HeadingGutter(level));

function headingLines(state) {
  const out = new RangeSetBuilder();
  syntaxTree(state).iterate({
    enter: (node) => {
      const h = HEADING.exec(node.name);
      if (!h) return undefined;
      const at = state.doc.lineAt(node.from).from;
      out.add(at, at, HEADING_GUTTER[Number(h[1]) - 1]);
      return false;
    },
  });
  return out.finish();
}

export const headingGutter = StateField.define({
  create: headingLines,
  update(value, tr) {
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? headingLines(tr.state)
      : value;
  },
  provide: (field) => gutterLineClass.from(field),
});

/* ---------------- номера: щелчок выделяет строку, протяжка — несколько ---------------- */

/**
 * Выделение строками с полей: нажали у строки — выделена она, повели вниз —
 * выделяются следующие. Shift+щелчок продолжает от прежнего места.
 */
export function selectLines(view, e) {
  if (e.button !== 0) return false;
  e.preventDefault();
  view.focus();
  const { doc } = view.state;
  const lineAt = (y) => doc.lineAt(view.lineBlockAtHeight(y - view.documentTop).from);
  const start = e.shiftKey ? doc.lineAt(view.state.selection.main.anchor) : lineAt(e.clientY);
  const put = (y) => {
    const end = lineAt(y);
    const down = end.from >= start.from;
    view.dispatch({
      selection: { anchor: down ? start.from : start.to, head: down ? end.to : end.from },
      effects: EditorView.scrollIntoView(down ? end.to : end.from, { y: "nearest", yMargin: 40 }),
      userEvent: "select.pointer",
    });
  };
  const move = (ev) => put(ev.clientY);
  hold(view, () => window.removeEventListener("mousemove", move));
  window.addEventListener("mousemove", move);
  put(e.clientY);
  return true;
}

export const numbered = () => [lineNumbers(), highlightActiveLine(), highlightActiveLineGutter()];

/* ---------------- разделы: свернуть всё под заголовком ---------------- */

/** Что прячется под заголовком на этой строке: до следующего того же уровня. */
function sectionAt(state, lineFrom) {
  let level = 0;
  let from = 0;
  let to = 0;
  syntaxTree(state).iterate({
    from: lineFrom,
    enter: (node) => {
      if (node.name === "Document") return undefined;
      const h = HEADING.exec(node.name);
      if (h && !level) {
        if (state.doc.lineAt(node.from).from !== lineFrom) return false;
        level = Number(h[1]);
        from = state.doc.lineAt(node.to).to;
        to = state.doc.length;
      } else if (h && level && Number(h[1]) <= level && node.from > from && to === state.doc.length) {
        to = state.doc.lineAt(node.from).from - 1;
      }
      return false;
    },
  });
  return level && to > from && state.sliceDoc(from, to).trim() ? { from, to } : null;
}

function foldedAt(state, pos) {
  let hit = null;
  foldedRanges(state).between(pos, pos, (from, to) => { if (from === pos) hit = { from, to }; });
  return hit;
}

class FoldMarker extends GutterMarker {
  constructor(closed) {
    super();
    this.closed = closed;
  }
  eq(o) { return o.closed === this.closed; }
  toDOM() {
    const s = document.createElement("span");
    s.className = `cm-md-fold${this.closed ? " is-closed" : ""}`;
    return s;
  }
}
const OPEN = new FoldMarker(false);
const CLOSED = new FoldMarker(true);

export const sections = () => [
  codeFolding({ placeholderText: "…" }),
  gutter({
    class: "cm-md-folds",
    lineMarker(view, line) {
      const { state } = view;
      if (!/^\s{0,3}#{1,6}\s/.test(state.doc.sliceString(line.from, Math.min(line.to, line.from + 12)))) return null;
      const end = state.doc.lineAt(line.from).to;
      if (foldedAt(state, end)) return CLOSED;
      return sectionAt(state, line.from) ? OPEN : null;
    },
    lineMarkerChange: (u) => u.docChanged || foldedRanges(u.startState) !== foldedRanges(u.state)
      || syntaxTree(u.startState) !== syntaxTree(u.state),
    domEventHandlers: {
      mousedown(view, line, e) {
        if (e.button !== 0 || !e.target.closest?.(".cm-md-fold")) return false;
        e.preventDefault();
        e.stopPropagation();
        const closed = foldedAt(view.state, view.state.doc.lineAt(line.from).to);
        const range = closed || sectionAt(view.state, line.from);
        if (range) view.dispatch({ effects: (closed ? unfoldEffect : foldEffect).of(range) });
        return true;
      },
    },
  }),
];
