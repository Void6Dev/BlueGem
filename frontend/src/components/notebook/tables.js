import { EditorState, Prec, StateField } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap } from "@codemirror/view";
import { redo, undo } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { t } from "@/lib/i18n";
import { hotkey } from "@/lib/hotkey";
import { cellsText, parseTable, serializeTable } from "@/components/notebook/tableModel";

/**
 * Таблица — таблицей, а не палочками.
 *
 * Правят прямо в ячейке: щёлкнул — и пиши. Tab и Enter ведут к соседней,
 * стрелки — вверх и вниз, а в тексте узла остаётся обычный markdown. Сырая
 * запись видна в режиме разметки.
 */

const INLINE = /\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~|==([^=]+)==|`([^`]+)`|\[\[([^\]]+)\]\]/g;
const TAGS = ["strong", "em", "s", "mark", "code"];

/** Оформление внутри ячейки — только то, что в неё и правда пишут. */
function paint(el, text, ctx) {
  el.textContent = "";
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    el.append(text.slice(at, m.index));
    const k = m.slice(1).findIndex((g) => g !== undefined);
    const node = document.createElement(TAGS[k] || "span");
    if (k === 5) {
      const [title, alias] = m[6].split(/\\?\|/);
      const known = ctx.current.byTitle.has(title.trim().toLowerCase());
      node.className = `cm-md-wiki is-link${known ? "" : " is-missing"}`;
      node.dataset.wiki = title.trim();
      node.textContent = alias || title;
    } else node.textContent = m[k + 1];
    el.append(node);
    at = m.index + m[0].length;
  }
  el.append(text.slice(at));
}

const plain = (text) => text.replace(/\\\|/g, "|");
const escaped = (text) => text.replace(/\s*\n\s*/g, " ").replace(/(?<!\\)\|/g, "\\|");

function caretToEnd(el) {
  const sel = window.getSelection();
  sel.selectAllChildren(el);
  sel.collapseToEnd();
}

class TableWidget extends WidgetType {
  constructor(text, ctx) {
    super();
    this.text = text;
    this.ctx = ctx;
  }
  eq(o) { return o.text === this.text; }
  get estimatedHeight() { return 38 * (this.text.split("\n").length - 1); }
  ignoreEvent() { return true; }

  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-grid";
    wrap.dataset.testid = "md-table";
    wrap.cell = (r, c) => wrap.querySelector(`[data-r="${r}"][data-c="${c}"]`);
    this.fill(wrap);

    const cellOf = (e) => e.target.closest?.("[data-r]");
    const apply = (rows, delim, focus) => {
      const from = view.posAtDOM(wrap);
      view.dispatch({
        changes: { from, to: from + wrap.text.length, insert: serializeTable(rows, delim) },
        userEvent: "input.table",
      });
      if (focus) go(...focus);
    };
    // Tab выделяет ячейку целиком, как в любой таблице: набрал — заменил.
    const go = (r, c, whole) => {
      const el = wrap.cell(r, c);
      if (!el) return false;
      el.focus();
      if (whole) window.getSelection().selectAllChildren(el);
      else caretToEnd(el);
      return true;
    };
    /** Выйти из таблицы в текст под ней (или над ней). */
    const leave = (up) => {
      const from = view.posAtDOM(wrap);
      const end = from + wrap.text.length;
      if (up && from > 0) view.dispatch({ selection: { anchor: from - 1 }, scrollIntoView: true });
      else if (up) return;
      else if (end >= view.state.doc.length) {
        view.dispatch({ changes: { from: end, insert: "\n\n" }, selection: { anchor: end + 2 }, scrollIntoView: true });
      } else view.dispatch({ selection: { anchor: end + 1 }, scrollIntoView: true });
      view.focus();
    };
    const commit = (cell) => {
      const { r, c } = cell.dataset;
      const { rows, delim } = parseTable(wrap.text);
      const next = escaped(cell.textContent).trim();
      const spot = rows[r]?.[c];
      if (!spot) {
        const all = cellsText(rows, delim.length);
        all[r][c] = next;
        apply(all, delim);
      } else if (spot.text !== next) {
        const from = view.posAtDOM(wrap);
        view.dispatch({
          changes: { from: from + spot.from, to: from + spot.to, insert: next },
          userEvent: "input.type",
        });
      }
    };

    wrap.addEventListener("focusin", (e) => {
      const cell = cellOf(e);
      if (!cell) return;
      wrap.last = [Number(cell.dataset.r), Number(cell.dataset.c)];
      // В работе ячейка показывает свою разметку, иначе её не поправить.
      if (cell.textContent !== plain(cell.raw)) {
        cell.textContent = plain(cell.raw);
        requestAnimationFrame(() => document.activeElement === cell && caretToEnd(cell));
      }
    });
    wrap.addEventListener("focusout", (e) => {
      const cell = cellOf(e);
      if (cell) paint(cell, plain(cell.raw), this.ctx);
    });
    wrap.addEventListener("input", (e) => {
      const cell = cellOf(e);
      if (cell && !e.isComposing) { wrap.own = cell; commit(cell); wrap.own = null; }
    });
    wrap.addEventListener("compositionend", (e) => {
      const cell = cellOf(e);
      if (cell) { wrap.own = cell; commit(cell); wrap.own = null; }
    });
    wrap.addEventListener("mousedown", (e) => {
      const el = e.target.closest?.("[data-wiki]");
      if (!el || e.button !== 0) return;
      e.preventDefault();
      this.ctx.current.follow(el.dataset.wiki);
    });
    wrap.addEventListener("keydown", (e) => {
      const cell = cellOf(e);
      if (!cell || e.isComposing) return;
      const [r, c] = [Number(cell.dataset.r), Number(cell.dataset.c)];
      const { rows, delim } = parseTable(wrap.text);
      const cols = delim.length;
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      const addRow = (col) => apply([...cellsText(rows, cols), Array(cols).fill("")], delim, [rows.length, col]);
      if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(hotkey(e))) {
        stop();
        (hotkey(e) === "y" || e.shiftKey ? redo : undo)(view);
      } else if (e.key === "Tab") {
        stop();
        const at = r * cols + c + (e.shiftKey ? -1 : 1);
        if (at < 0) leave(true);
        else if (!go(Math.floor(at / cols), at % cols, true)) addRow(0);
      } else if (e.key === "Enter") {
        stop();
        if (!go(r + 1, c)) addRow(c);
      } else if (e.key === "Escape") {
        stop();
        leave(false);
      } else if (e.key === "ArrowDown") {
        stop();
        if (!go(r + 1, c)) leave(false);
      } else if (e.key === "ArrowUp") {
        stop();
        if (!go(r - 1, c)) leave(true);
      }
    });

    const bar = document.createElement("div");
    bar.className = "cm-md-gridbar";
    bar.contentEditable = "false";
    const button = (id, label, run) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.dataset.testid = `md-table-${id}`;
      b.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const { rows, delim } = parseTable(wrap.text);
        run(cellsText(rows, delim.length), delim, wrap.last || [rows.length - 1, delim.length - 1]);
      });
      bar.appendChild(b);
    };
    button("row-add", t("md.rowAdd"), (rows, delim, [r, c]) => {
      rows.splice(r + 1, 0, Array(delim.length).fill(""));
      apply(rows, delim, [r + 1, c]);
    });
    button("col-add", t("md.colAdd"), (rows, delim, [r, c]) => {
      rows.forEach((row) => row.splice(c + 1, 0, ""));
      apply(rows, delim.toSpliced(c + 1, 0, "---"), [r, c + 1]);
    });
    button("row-del", t("md.rowDel"), (rows, delim, [r, c]) => {
      // Шапка у таблицы одна: без неё это уже не таблица.
      if (r === 0) return;
      apply(rows.toSpliced(r, 1), delim, [r - 1, c]);
    });
    button("col-del", t("md.colDel"), (rows, delim, [r, c]) => {
      if (delim.length < 2) return;
      apply(rows.map((row) => row.toSpliced(c, 1)), delim.toSpliced(c, 1), [r, Math.max(0, c - 1)]);
    });
    button("del", t("md.tableDel"), () => {
      const from = view.posAtDOM(wrap);
      view.dispatch({
        changes: { from, to: from + wrap.text.length },
        selection: { anchor: from },
        userEvent: "delete",
      });
      view.focus();
    });
    wrap.appendChild(bar);
    return wrap;
  }

  /** Разложить текст по ячейкам, не трогая ту, в которой сейчас пишут. */
  fill(wrap) {
    const { rows, delim } = parseTable(this.text);
    const all = cellsText(rows, delim.length);
    const shape = `${all.length}x${delim.length}`;
    wrap.text = this.text;
    let refocus = null;
    if (wrap.shape !== shape) {
      // Отмена добавленной строки убирает ячейку, в которой стоял курсор, —
      // ставим его в ближайшую оставшуюся, а не теряем.
      if (wrap.contains(document.activeElement) && wrap.last) {
        refocus = [Math.min(wrap.last[0], all.length - 1), Math.min(wrap.last[1], delim.length - 1)];
      }
      wrap.shape = shape;
      const table = document.createElement("table");
      all.forEach((row, r) => {
        const tr = table.insertRow();
        row.forEach((_, c) => {
          const cell = document.createElement(r === 0 ? "th" : "td");
          cell.contentEditable = "plaintext-only";
          cell.dataset.r = r;
          cell.dataset.c = c;
          cell.spellcheck = true;
          tr.appendChild(cell);
        });
      });
      wrap.querySelector("table")?.remove();
      wrap.prepend(table);
    }
    for (const cell of wrap.querySelectorAll("[data-r]")) {
      const text = all[cell.dataset.r][cell.dataset.c];
      const same = cell.raw === text;
      cell.raw = text;
      if (cell === wrap.own || same) continue;
      if (cell === document.activeElement) { cell.textContent = plain(text); caretToEnd(cell); }
      else paint(cell, plain(text), this.ctx);
    }
    if (refocus) { wrap.cell(...refocus).focus(); caretToEnd(wrap.cell(...refocus)); }
  }

  updateDOM(wrap) {
    this.fill(wrap);
    return true;
  }
}

function build(state, ctx) {
  const out = [];
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === "Document") return undefined;
      if (node.name === "Table") {
        const from = state.doc.lineAt(node.from).from;
        const to = state.doc.lineAt(node.to).to;
        out.push(Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to), ctx), block: true }).range(from, to));
      }
      return false;
    },
  });
  return Decoration.set(out);
}

export function tables(ctx) {
  const field = StateField.define({
    create: (state) => build(state, ctx),
    update: (value, tr) => (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)
      ? build(tr.state, ctx) : value),
    provide: (f) => [
      EditorView.decorations.from(f),
      EditorView.atomicRanges.of((view) => view.state.field(f, false) || Decoration.none),
    ],
  });
  const tableAt = (state, pos, edge) => {
    let hit = null;
    state.field(field).between(pos, pos, (from, to) => {
      if (edge === "end" ? to === pos : from === pos || to === pos) hit = { from, to };
    });
    return hit;
  };
  return [
    field,
    // Набор вплотную к таблице не должен попасть в её крайнюю ячейку.
    EditorState.transactionFilter.of((tr) => {
      if (!tr.isUserEvent("input.type") && !tr.isUserEvent("input.paste")) return tr;
      const { main } = tr.startState.selection;
      if (!main.empty) return tr;
      // И строка сразу под таблицей — тоже: в markdown таблица тянется до
      // пустой строки, и набранное там стало бы ещё одним рядом.
      const under = main.head > 0 && !tr.startState.doc.lineAt(main.head).length
        && tableAt(tr.startState, main.head - 1, "end");
      const hit = under || tableAt(tr.startState, main.head);
      if (!hit) return tr;
      let text = null;
      tr.changes.iterChanges((from, to, _a, _b, ins) => { if (from === main.head && to === from) text = ins.toString(); });
      if (!text) return tr;
      const below = main.head >= hit.to;
      const insert = below ? `${under ? "\n" : "\n\n"}${text}` : `${text}\n\n`;
      return {
        changes: { from: main.head, insert },
        selection: { anchor: main.head + (below ? insert.length : text.length) },
        scrollIntoView: true,
        userEvent: "input",
      };
    }),
    Prec.high(keymap.of([{
      // Backspace под таблицей сначала выделяет её целиком, потом удаляет.
      key: "Backspace",
      run: (view) => {
        const { main } = view.state.selection;
        if (!main.empty || main.head === 0) return false;
        const hit = tableAt(view.state, main.head, "end") || tableAt(view.state, main.head - 1, "end");
        if (!hit) return false;
        view.dispatch({ selection: { anchor: hit.from, head: hit.to } });
        return true;
      },
    }])),
  ];
}

/** Поставить курсор в первую ячейку таблицы, начинающейся в `pos`. */
export function focusTable(view, pos) {
  requestAnimationFrame(() => {
    for (const el of view.contentDOM.querySelectorAll(".cm-md-grid")) {
      if (view.posAtDOM(el) !== pos) continue;
      const cell = el.querySelector('[data-r="0"][data-c="0"]');
      cell?.focus();
      if (cell) window.getSelection().selectAllChildren(cell);
    }
  });
}
