import { EditorSelection } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { wikiAt } from "@/components/notebook/livePreview";

/** Правки блокнота: по кнопкам, клавишам и из меню «/». */

const MARKER = /^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;
const LIST = /^(\s*)([-*+]|\d+[.)]) /;
const TASK = /^(\s*(?:[-*+]|\d+[.)]) )\[([ xX])\] /;
const INDENT = "    ";
const NODE_OF = { "**": "StrongEmphasis", "*": "Emphasis", "~~": "Strikethrough", "==": "Highlight", "`": "InlineCode" };

/** Строки, задетые выделением. Край в самом начале строки её не задевает. */
function touchedLines(state) {
  const nums = new Set();
  for (const r of state.selection.ranges) {
    const first = state.doc.lineAt(r.from).number;
    const end = state.doc.lineAt(r.to);
    const last = !r.empty && r.to === end.from ? end.number - 1 : end.number;
    for (let n = first; n <= Math.max(first, last); n += 1) nums.add(n);
  }
  return [...nums].sort((a, b) => a - b).map((n) => state.doc.line(n));
}

/**
 * Куски, которые и правда оформляются: по одному на строку (разметка внутри
 * строки через перенос не живёт), без отметки списка, без пробелов по краям
 * («**слово **» — уже не жирный) и не разрезая [[ссылку]] пополам.
 */
function pieces(state, range) {
  const r = range.empty ? (state.wordAt(range.head) || range) : range;
  const out = [];
  for (let pos = r.from; pos <= r.to;) {
    const line = state.doc.lineAt(pos);
    const lead = pos === line.from ? (MARKER.exec(line.text)?.[0].length || 0) : 0;
    let from = Math.min(r.to, pos + lead);
    let to = Math.min(r.to, line.to);
    const text = state.sliceDoc(from, to);
    if (text.trim()) {
      from += text.length - text.trimStart().length;
      to -= text.length - text.trimEnd().length;
      const head = wikiAt(state, from);
      const tail = wikiAt(state, to);
      if (head && head.from < from && head.to > from) from = head.from;
      if (tail && tail.from < to && tail.to > to) to = tail.to;
      out.push({ from, to });
    }
    pos = line.to + 1;
  }
  return out;
}

/** Значки, в которые кусок уже обёрнут, — чтобы повторное нажатие их сняло. */
function marksAround(state, { from, to }, before, after) {
  const want = NODE_OF[before];
  for (const [pos, side] of want ? [[from, 1], [to, -1]] : []) {
    for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
      if (n.name !== want || n.from > from || n.to < to) continue;
      const open = n.firstChild;
      const close = n.lastChild;
      if (open && close && open.from !== close.from) return [open, close].map((m) => ({ from: m.from, to: m.to }));
    }
  }
  // «*» рядом с «**» — это жирный, а не курсив: по соседним знакам не судим.
  if (before === "*") return null;
  const [a, b] = [before.length, after.length];
  if (state.sliceDoc(from - a, from) === before && state.sliceDoc(to, to + b) === after) {
    return [{ from: from - a, to: from }, { from: to, to: to + b }];
  }
  const text = state.sliceDoc(from, to);
  if (text.length > a + b && text.startsWith(before) && text.endsWith(after)) {
    return [{ from, to: from + a }, { from: to - b, to }];
  }
  return null;
}

/**
 * Обернуть выделенное; повтор снимает. Без выделения — слово под курсором, а
 * на пустом месте — пара значков с курсором внутри.
 */
export function wrap(view, before, after = before) {
  const { state } = view;
  view.dispatch(state.changeByRange((range) => {
    const list = pieces(state, range);
    if (!list.length) {
      return {
        changes: { from: range.head, insert: before + after },
        range: EditorSelection.cursor(range.head + before.length),
      };
    }
    const marks = list.map((p) => marksAround(state, p, before, after));
    const off = marks.every(Boolean);
    const changes = state.changes(off ? marks.flat() : list.filter((_, i) => !marks[i]).flatMap((p) => [
      { from: p.from, insert: before }, { from: p.to, insert: after },
    ]));
    if (range.empty) {
      const { from } = list[0];
      return { changes, range: EditorSelection.cursor(changes.mapPos(range.head, range.head === from ? 1 : -1)) };
    }
    const from = changes.mapPos(list[0].from, 1);
    const to = changes.mapPos(list[list.length - 1].to, -1);
    return { changes, range: range.anchor <= range.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from) };
  }), { scrollIntoView: true, userEvent: "input.format" });
  view.focus();
  return true;
}

/**
 * Правка в начале строк с курсором, который едет вместе с текстом.
 * Без этого вставка ровно в позицию курсора оставляет его перед вставленным
 * («## » оказывалось после набранного заголовка).
 */
function applyKeepingCaret(view, spec) {
  const { state } = view;
  const changes = state.changes(spec);
  view.dispatch({
    changes,
    selection: state.selection.map(changes, 1),
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/** Список, задача, цитата — префикс каждой задетой строки; повтор снимает. */
export function prefixLines(view, prefix) {
  const all = touchedLines(view.state);
  // Пустые строки между абзацами в список не превращаем.
  const ls = all.length > 1 ? all.filter((l) => l.text.trim()) : all;
  const same = (text) => (prefix === "1. "
    ? /^\s*\d+[.)] /.test(text) && !/\[[ xX]\]/.test(text)
    : text.trimStart().startsWith(prefix) && !(prefix === "- " && TASK.test(text)));
  const already = ls.length > 0 && ls.every((l) => same(l.text));
  return applyKeepingCaret(view, ls.map((l, i) => {
    const m = MARKER.exec(l.text);
    const from = l.from + (m ? m[1].length : 0);
    const to = l.from + (m ? m[0].length : 0);
    if (already) return { from, to, insert: "" };
    return { from, to, insert: prefix === "1. " ? `${i + 1}. ` : prefix };
  }));
}

/** level: 0–6, или "cycle" — нет → H1 → H2 → H3 → нет. */
export function heading(view, level) {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const m = /^\s{0,3}(#{1,6})\s+/.exec(line.text);
  const cur = m ? m[1].length : 0;
  const next = level === "cycle" ? (cur >= 3 ? 0 : cur + 1) : (cur === level ? 0 : level);
  return applyKeepingCaret(view, {
    from: line.from, to: line.from + (m ? m[0].length : 0), insert: next ? `${"#".repeat(next)} ` : "",
  });
}

/** Ctrl+Enter: обычная строка становится задачей, задача — отмечается. */
export function toggleTask(view) {
  const ls = touchedLines(view.state).filter((l) => l.text.trim());
  if (!ls.length || !ls.every((l) => TASK.test(l.text))) return prefixLines(view, "- [ ] ");
  const done = ls.every((l) => /[xX]/.test(TASK.exec(l.text)[2]));
  return applyKeepingCaret(view, ls.map((l) => {
    const at = l.from + TASK.exec(l.text)[1].length + 1;
    return { from: at, to: at + 1, insert: done ? " " : "x" };
  }));
}

/** Tab в списке — вложить пункт, Shift+Tab — вынести обратно. */
export function indentList(view, dir) {
  const ls = touchedLines(view.state);
  if (!ls.some((l) => LIST.test(l.text))) return false;
  const changes = ls.filter((l) => LIST.test(l.text)).map((l) => {
    if (dir > 0) return { from: l.from, insert: INDENT };
    const lead = /^\s*/.exec(l.text)[0];
    return { from: l.from, to: l.from + (lead.startsWith("\t") ? 1 : Math.min(INDENT.length, lead.length)) };
  });
  return applyKeepingCaret(view, changes);
}

/** Линейка, таблица, блок кода: с пустой строкой сверху и снизу. */
export function insertBlock(view, chunk, caretBack = 0) {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const before = line.text.trim() ? "\n\n" : "";
  const nextLine = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
  // После блока всегда есть куда поставить курсор, даже в конце текста.
  const after = !nextLine ? "\n" : nextLine.text.trim() ? "\n\n" : "";
  const from = line.text.trim() ? line.to : line.from;
  const at = from + before.length;
  view.dispatch({
    changes: { from, to: line.to, insert: before + chunk + after },
    selection: { anchor: at + chunk.length - caretBack },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return at;
}

export function insertLink(view) {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const insert = `[${text}](https://)`;
  view.dispatch({
    changes: { from, to, insert },
    // Есть текст — курсор в адрес, нет — в подпись.
    selection: { anchor: text ? from + insert.length - 1 : from + 1 },
    scrollIntoView: true,
    userEvent: "input.format",
  });
  view.focus();
  return true;
}

/** Значок поверх выделенного («*», «_», «`»…) оборачивает его, а не стирает. */
export function surroundSelection(view, _from, _to, text) {
  if (!/^[*_~=`]$/.test(text) || view.state.selection.ranges.every((r) => r.empty)) return false;
  const pair = text === "~" || text === "=" ? text + text : text;
  return wrap(view, pair);
}
