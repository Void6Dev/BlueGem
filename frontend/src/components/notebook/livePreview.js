import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { haptic } from "@/lib/platform";
import { hold, refresh, reveal, touches } from "@/components/notebook/reveal";

/**
 * Живое оформление блокнота.
 *
 * Правило одно: щелчок по тексту не должен двигать текст. Поэтому отметки
 * списков и задач занимают одно и то же место и собранными, и сырыми, решётки
 * заголовка в большом блокноте висят на полях, а остальные значки появляются
 * только у слова, в которое поставили курсор.
 */

const hide = Decoration.replace({});
const mark = (cls) => Decoration.mark({ class: cls });
const lineDeco = (cls) => Decoration.line({ class: cls });
const WIKI = /\[\[([^\]\n]+?)\]\]/g;
const SAFE_URL = /^(https?:|mailto:)/i;

class BulletWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-md-bullet";
    return s;
  }
}

class CheckWidget extends WidgetType {
  constructor(checked, pos) {
    super();
    this.checked = checked;
    this.pos = pos;
  }
  eq(o) { return o.checked === this.checked && o.pos === this.pos; }
  toDOM(view) {
    const slot = document.createElement("span");
    slot.className = "cm-md-checkslot";
    const box = document.createElement("span");
    box.className = `cm-md-check${this.checked ? " is-on" : ""}`;
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", String(this.checked));
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      haptic("tick");
      view.dispatch({
        changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? " " : "x" },
        userEvent: "input.task",
      });
    });
    slot.appendChild(box);
    return slot;
  }
  ignoreEvent() { return true; }
}

class RuleWidget extends WidgetType {
  eq() { return true; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-md-hr";
    return s;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const rule = Decoration.replace({ widget: new RuleWidget() });

function inCode(tree, pos) {
  for (let n = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === "InlineCode" || n.name === "FencedCode") return true;
  }
  return false;
}

/** Ссылка [[Узел|подпись]] в позиции — для щелчка и всплывающей карточки. */
export function wikiAt(state, pos) {
  const line = state.doc.lineAt(pos);
  for (const m of line.text.matchAll(WIKI)) {
    const from = line.from + m.index;
    const to = from + m[0].length;
    if (pos >= from && pos <= to) return { from, to, title: m[1].split("|")[0].trim() };
  }
  return null;
}

function build(view, ctx) {
  const { state } = view;
  const { doc } = state;
  const tree = syntaxTree(state);
  const near = (from, to) => touches(state, from, to);
  const out = [];
  const spaceAfter = (to) => (doc.sliceString(to, to + 1) === " " ? to + 1 : to);
  const lines = (from, to, cls) => {
    const last = doc.lineAt(to).number;
    for (let n = doc.lineAt(from).number; n <= last; n += 1) out.push(lineDeco(cls).range(doc.line(n).from));
  };
  /** Значок разметки: курсор у своего слова — приглушить, иначе спрятать. */
  const markOrHide = (from, to, shown) => {
    if (to > from) out.push((shown ? mark("cm-md-mark") : hide).range(from, to));
  };
  const link = (from, to, cls, attributes) => {
    out.push(Decoration.mark({ attributes: { class: cls, ...attributes } }).range(from, to));
  };

  for (const { from, to } of view.visibleRanges) {
    // [[Ссылки]] — первыми: разбор markdown видит в них обычные скобки, и
    // его правила для ссылок их задевать не должны.
    const wiki = [];
    for (const m of doc.sliceString(from, to).matchAll(WIKI)) {
      const a = from + m.index;
      const b = a + m[0].length;
      if (inCode(tree, a)) continue;
      wiki.push([a, b]);
      // [[Анна|Анны]]: ведёт к «Анна», а показывается «Анны».
      const bar = m[1].indexOf("|");
      const title = (bar >= 0 ? m[1].slice(0, bar) : m[1]).trim();
      const known = ctx.current.byTitle.has(title.toLowerCase());
      const cls = `cm-md-wiki${known ? "" : " is-missing"}`;
      if (near(a, b)) {
        link(a, b, cls, { "data-wiki": title });
        continue;
      }
      // Пустая подпись ([[Анна|]]) — показываем ссылку целиком.
      const aliasFrom = a + 2 + bar + 1;
      const shownFrom = bar >= 0 && aliasFrom < b - 2 ? aliasFrom : a + 2;
      out.push(hide.range(a, shownFrom));
      link(shownFrom, b - 2, `${cls} is-link`, { "data-wiki": title });
      out.push(hide.range(b - 2, b));
    }
    const clash = (a, b) => wiki.some(([x, y]) => a < y && b > x);

    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const { name } = ref;
        const node = ref.node;
        const parent = node.parent;
        if (clash(ref.from, ref.to) && /^(Link|LinkMark|URL|LinkLabel)$/.test(name)) return false;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) { lines(ref.from, ref.to, `cm-md-h${h[1]}`); return undefined; }
        switch (name) {
          case "HeaderMark": {
            const line = doc.lineAt(ref.from);
            const shown = near(line.from, line.to);
            // Закрывающие решётки («## Глава ##») — обычный значок.
            if (ref.from !== parent.from) { markOrHide(ref.from, ref.to, shown); break; }
            const end = spaceAfter(ref.to);
            if (shown) out.push(mark("cm-md-hash").range(ref.from, end));
            else out.push(hide.range(ref.from, end));
            break;
          }
          case "EmphasisMark":
          case "StrikethroughMark":
          case "HighlightMark":
            markOrHide(ref.from, ref.to, near(parent.from, parent.to));
            break;
          case "CodeMark":
            if (parent?.name === "InlineCode") markOrHide(ref.from, ref.to, near(parent.from, parent.to));
            else lines(ref.from, ref.to, "cm-md-fence");
            break;
          case "CodeInfo": out.push(mark("cm-md-mark").range(ref.from, ref.to)); break;
          case "StrongEmphasis": out.push(mark("cm-md-strong").range(ref.from, ref.to)); break;
          case "Emphasis": out.push(mark("cm-md-em").range(ref.from, ref.to)); break;
          case "Strikethrough": out.push(mark("cm-md-strike").range(ref.from, ref.to)); break;
          case "Highlight": out.push(mark("cm-md-highlight").range(ref.from, ref.to)); break;
          case "InlineCode": out.push(mark("cm-md-code").range(ref.from, ref.to)); break;
          case "Link": {
            const url = node.getChild("URL");
            const href = url ? doc.sliceString(url.from, url.to) : "";
            const live = !near(ref.from, ref.to) && SAFE_URL.test(href);
            link(ref.from, ref.to, `cm-md-link${live ? " is-link" : ""}`, live ? { "data-url": href, title: href } : {});
            break;
          }
          case "LinkMark":
          case "LinkTitle":
            if (parent?.name === "Link") markOrHide(ref.from, ref.to, near(parent.from, parent.to));
            break;
          case "URL":
            if (parent?.name === "Link") markOrHide(ref.from, ref.to, near(parent.from, parent.to));
            else if (parent?.name !== "Image") {
              const href = doc.sliceString(ref.from, ref.to);
              const live = !near(ref.from, ref.to) && SAFE_URL.test(href);
              link(ref.from, ref.to, `cm-md-link${live ? " is-link" : ""}`, live ? { "data-url": href } : {});
            }
            break;
          case "Blockquote": lines(ref.from, ref.to, "cm-md-quote"); break;
          case "QuoteMark": {
            const end = spaceAfter(ref.to);
            if (near(ref.from, ref.to)) out.push(mark("cm-md-mark").range(ref.from, ref.to));
            else out.push(hide.range(ref.from, end));
            break;
          }
          case "ListMark": {
            const line = doc.lineAt(ref.from);
            const end = spaceAfter(ref.to);
            const task = parent?.getChild("Task")?.getChild("TaskMarker");
            const ordered = parent?.parent?.name === "OrderedList";
            // Уровень вложенности — отступом строки, а не пробелами: так
            // перенесённый ряд пункта встаёт ровно под его текст.
            if (!doc.sliceString(line.from, ref.from).trim()) {
              let depth = -1;
              for (let n = parent; n; n = n.parent) if (n.name === "BulletList" || n.name === "OrderedList") depth += 1;
              const done = task && /x/i.test(doc.sliceString(task.from, task.to));
              out.push(Decoration.line({
                attributes: { class: `cm-md-li${done ? " is-done" : ""}`, style: `--li: ${Math.max(0, depth)}` },
              }).range(line.from));
              if (ref.from > line.from) out.push(hide.range(line.from, ref.from));
            }
            if (task) {
              if (near(ref.from, task.to)) out.push(mark("cm-md-mark").range(ref.from, task.to));
              else {
                const checked = /x/i.test(doc.sliceString(task.from, task.to));
                out.push(Decoration.replace({ widget: new CheckWidget(checked, task.from) })
                  .range(ref.from, spaceAfter(task.to)));
              }
            } else if (ordered) out.push(mark("cm-md-limark is-ordered").range(ref.from, end));
            else if (near(ref.from, ref.to)) out.push(mark("cm-md-limark").range(ref.from, end));
            else out.push(bullet.range(ref.from, end));
            break;
          }
          case "FencedCode": {
            lines(ref.from, ref.to, "cm-md-codeblock");
            out.push(lineDeco("is-first").range(doc.lineAt(ref.from).from));
            out.push(lineDeco("is-last").range(doc.lineAt(ref.to).from));
            break;
          }
          case "HorizontalRule":
            if (near(ref.from, ref.to)) out.push(mark("cm-md-mark").range(ref.from, ref.to));
            else out.push(rule.range(ref.from, ref.to));
            break;
          // Таблицу целиком рисует tables.js.
          case "Table": return false;
          default:
        }
        return undefined;
      },
    });
  }
  return Decoration.set(out, true);
}

/**
 * Ссылка под указателем. Собранную открывает щелчок, раскрытую (в ней стоит
 * курсор, её правят) — щелчок с Ctrl.
 */
const linkUnder = (e) => e.target.closest?.(
  e.ctrlKey || e.metaKey ? "[data-wiki], [data-url]" : ".is-link[data-wiki], .is-link[data-url]",
) || null;

/**
 * Мышь в тексте. Переход по ссылке — на отпускании и только если мышь стояла
 * на месте: нажатие на ссылке бывает и началом выделения.
 */
export function pointer(ctx) {
  return EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0) return false;
      const el = e.detail === 1 && !e.shiftKey && !e.altKey ? linkUnder(e) : null;
      const { wiki, url } = el?.dataset || {};
      hold(view, (up) => {
        if (!el || up.type !== "mouseup" || !view.state.selection.main.empty) return;
        if (Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) > 4) return;
        if (wiki) ctx.current.follow(wiki);
        else if (url) window.open(url, "_blank", "noopener,noreferrer");
      });
      return false;
    },
  });
}

export function livePreview(ctx) {
  return ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = build(view, ctx); }
    update(u) {
      if (u.docChanged || u.viewportChanged
        || u.startState.field(reveal) !== u.state.field(reveal)
        || syntaxTree(u.startState) !== syntaxTree(u.state)
        || u.transactions.some((tr) => tr.effects.some((e) => e.is(refresh)))) {
        this.decorations = build(u.view, ctx);
      }
    }
  }, { decorations: (v) => v.decorations });
}
