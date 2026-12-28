import { heading, insertBlock, insertLink, prefixLines } from "@/components/notebook/commands";
import { focusTable } from "@/components/notebook/tables";

/** [[ — подсказка из названий узлов проекта. */
export function wikiCompletion(ctx) {
  return (context) => {
    const m = context.matchBefore(/\[\[[^\]\n]*$/);
    if (!m) return null;
    const q = m.text.slice(2).trim().toLowerCase();
    const starts = (n) => Number(!n.title.toLowerCase().startsWith(q));
    const picked = ctx.current.nodes
      .filter((n) => n.title && (!q || n.title.toLowerCase().includes(q)))
      .sort((a, b) => starts(a) - starts(b))
      .slice(0, 40);
    if (!picked.length) return null;
    return {
      from: m.from + 2,
      filter: false,
      options: picked.map(({ title, nodeType }) => ({
        label: title,
        detail: nodeType?.label,
        dot: nodeType?.color || "#64748b",
        apply: (view, _c, from, to) => {
          const close = view.state.sliceDoc(to, to + 2) === "]]" ? "" : "]]";
          view.dispatch({
            changes: { from, to, insert: title + close },
            selection: { anchor: from + title.length + 2 },
          });
        },
      })),
    };
  };
}

export function insertTable(view, tr) {
  const at = insertBlock(view, `| ${tr("md.col")} 1 | ${tr("md.col")} 2 |\n| --- | --- |\n|  |  |`);
  focusTable(view, at);
}

/** Блоки меню «/». `words` — по чему ещё искать: и по-русски, и по-английски. */
const blocksOf = (tr) => [
  { id: "h1", glyph: "H1", hint: "Ctrl+1", words: "заголовок heading title h1", run: (v) => heading(v, 1) },
  { id: "h2", glyph: "H2", hint: "Ctrl+2", words: "заголовок heading h2", run: (v) => heading(v, 2) },
  { id: "h3", glyph: "H3", hint: "Ctrl+3", words: "заголовок heading h3", run: (v) => heading(v, 3) },
  { id: "bullet", glyph: "•", hint: "Ctrl+Shift+L", words: "список маркированный list bullet ul", run: (v) => prefixLines(v, "- ") },
  { id: "numbered", glyph: "1.", words: "список нумерованный list numbered ol", run: (v) => prefixLines(v, "1. ") },
  { id: "task", glyph: "☑", hint: "Ctrl+Enter", words: "задача чекбокс галочка task todo checkbox", run: (v) => prefixLines(v, "- [ ] ") },
  { id: "quote", glyph: "❝", hint: "Ctrl+Shift+Q", words: "цитата quote", run: (v) => prefixLines(v, "> ") },
  { id: "table", glyph: "▦", words: "таблица table grid", run: (v) => insertTable(v, tr) },
  { id: "codeBlock", glyph: "{}", words: "код code block", run: (v) => insertBlock(v, "```\n\n```", 4) },
  { id: "hr", glyph: "—", words: "разделитель линия divider rule hr", run: (v) => insertBlock(v, "---") },
  {
    id: "nodeLink",
    glyph: "[[",
    hint: "[[",
    words: "ссылка узел link node wiki",
    run: (v, open) => { v.dispatch(v.state.replaceSelection("[[")); open(v); },
  },
  { id: "link", glyph: "↗", words: "ссылка адрес сайт link url", run: (v) => insertLink(v) },
].map((b) => ({ ...b, label: tr(`md.${b.id}`) }));

/** «/» в начале слова — меню блоков. */
export function slashCompletion(tr, openCompletion) {
  return (context) => {
    const m = context.matchBefore(/(?:^|\s)\/[\p{L}\p{N}]*$/u);
    if (!m) return null;
    const from = m.from + m.text.indexOf("/");
    const q = context.state.sliceDoc(from + 1, context.pos).toLowerCase();
    const options = blocksOf(tr)
      .filter((b) => !q || `${b.label.toLowerCase()} ${b.words}`.split(/\s+/).some((w) => w.startsWith(q)))
      .map((b) => ({
        label: b.label,
        detail: b.hint,
        glyph: b.glyph,
        apply: (view, _c, a, to) => {
          view.dispatch({ changes: { from: a, to }, selection: { anchor: a }, userEvent: "input.complete" });
          b.run(view, openCompletion);
        },
      }));
    return options.length ? { from, filter: false, options } : null;
  };
}

/** Слева в строке подсказки: цвет типа узла или значок блока. */
export const optionBadge = {
  position: 20,
  render(option) {
    const s = document.createElement("span");
    s.className = option.dot ? "cm-md-optdot" : "cm-md-optglyph";
    if (option.dot) s.style.background = option.dot;
    else s.textContent = option.glyph || "";
    return s;
  },
};
