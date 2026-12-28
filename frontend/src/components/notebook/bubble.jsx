import { StateField } from "@codemirror/state";
import { showTooltip } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { createRoot } from "react-dom/client";
import {
  Bold, Code2, Heading, Highlighter, Italic, Link2, List, Quote, Strikethrough,
} from "lucide-react";
import { t } from "@/lib/i18n";
import { heading, insertLink, prefixLines, wrap } from "@/components/notebook/commands";
import { reveal } from "@/components/notebook/reveal";

/** Кнопки над выделенным: выделил мышью — оформление уже под рукой. */

const ACTIONS = [
  { id: "bold", icon: Bold, node: "StrongEmphasis", key: "Ctrl+B", run: (v) => wrap(v, "**") },
  { id: "italic", icon: Italic, node: "Emphasis", key: "Ctrl+I", run: (v) => wrap(v, "*") },
  { id: "strike", icon: Strikethrough, node: "Strikethrough", key: "Ctrl+U", run: (v) => wrap(v, "~~") },
  { id: "highlight", icon: Highlighter, node: "Highlight", key: "Ctrl+Shift+H", run: (v) => wrap(v, "==") },
  { id: "code", icon: Code2, node: "InlineCode", key: "Ctrl+E", run: (v) => wrap(v, "`") },
  null,
  { id: "nodeLink", label: "[[ ]]", key: "Ctrl+Shift+K", run: (v) => wrap(v, "[[", "]]") },
  { id: "link", icon: Link2, run: insertLink },
  null,
  { id: "heading", icon: Heading, node: "Heading", run: (v) => heading(v, "cycle") },
  { id: "bullet", icon: List, node: "ListItem", key: "Ctrl+Shift+L", run: (v) => prefixLines(v, "- ") },
  { id: "quote", icon: Quote, node: "Blockquote", key: "Ctrl+Shift+Q", run: (v) => prefixLines(v, "> ") },
];

/** Чем уже оформлено выделенное — эти кнопки горят. */
function activeNodes(state) {
  const { from, to } = state.selection.main;
  const names = new Set();
  for (let n = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (n.to >= to || n.name === "ListItem") names.add(n.name.startsWith("ATXHeading") ? "Heading" : n.name);
  }
  return names;
}

function Bar({ view }) {
  const on = activeNodes(view.state);
  return ACTIONS.map((a, i) => (a ? (
    <button
      key={a.id}
      type="button"
      data-testid={`md-bubble-${a.id}`}
      title={`${t(`md.${a.id}`)}${a.key ? ` · ${a.key}` : ""}`}
      className={on.has(a.node) ? "is-on" : ""}
      onClick={() => a.run(view)}
    >
      {a.icon ? <a.icon className="w-[15px] h-[15px]" /> : a.label}
    </button>
    // eslint-disable-next-line react/no-array-index-key
  ) : <span key={`sep${i}`} className="cm-md-bubble-sep" />));
}

function create(view) {
  const dom = document.createElement("div");
  dom.className = "cm-md-bubble";
  dom.dataset.testid = "md-bubble";
  // Нажатие на кнопку не должно снимать выделение, к которому она относится.
  dom.addEventListener("mousedown", (e) => e.preventDefault());
  const root = createRoot(dom);
  const render = () => root.render(<Bar view={view} />);
  render();
  return {
    dom,
    offset: { x: 0, y: 6 },
    update: render,
    destroy: () => setTimeout(() => root.unmount()),
  };
}

function tooltipOf(state) {
  const { main } = state.selection;
  const { focus, held } = state.field(reveal);
  if (!focus || held || main.empty || !state.sliceDoc(main.from, main.to).trim()) return null;
  return { pos: main.from, end: main.to, above: true, create };
}

export const bubble = StateField.define({
  create: tooltipOf,
  update(value, tr) {
    const same = !tr.docChanged && !tr.selection && tr.startState.field(reveal) === tr.state.field(reveal);
    return same ? value : tooltipOf(tr.state);
  },
  provide: (f) => showTooltip.from(f),
});
