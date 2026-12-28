import {
  forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Bold, Check, CheckSquare, Code2, FileText, Heading, Highlighter, Italic, Link2, List, ListOrdered,
  Minus, Quote, Strikethrough, Table2,
} from "lucide-react";
import { Annotation, Compartment, EditorState, Prec, Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder as cmPlaceholder, tooltips } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdownKeymap } from "@codemirror/lang-markdown";
import {
  autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, startCompletion,
} from "@codemirror/autocomplete";
import { closeSearchPanel, panels, search, searchKeymap } from "@/components/notebook/search";
import { useT } from "@/lib/i18n";
import { haptic, useIsMobile } from "@/lib/platform";
import { notebookLanguage } from "@/components/notebook/language";
import { refresh, revealTracking } from "@/components/notebook/reveal";
import { livePreview, pointer } from "@/components/notebook/livePreview";
import { tables } from "@/components/notebook/tables";
import { headingGutter, numbered, sections, selectLines } from "@/components/notebook/gutters";
import {
  heading, indentList, insertBlock, insertLink, prefixLines, surroundSelection, toggleTask, wrap,
} from "@/components/notebook/commands";
import {
  insertTable, optionBadge, slashCompletion, wikiCompletion,
} from "@/components/notebook/completions";
import { bubble } from "@/components/notebook/bubble";
import { linkCard } from "@/components/notebook/linkCard";
import { useNotebookPrefs } from "@/components/notebook/prefs";
import "@/components/markdown-editor.css";

/**
 * Описание узла — блокнот с живым оформлением, как в Obsidian.
 *
 * Пишут обычный текст, а видят его уже оформленным: заголовок крупным, жирный
 * жирным, пункты списка с точками, задачи с галочками, [[ссылки на узлы]]
 * плашками, таблицы таблицами. Значки разметки появляются только у того места,
 * которого касается курсор. Ушли из поля — весь текст показан собранным.
 *
 * Это CodeMirror — тот же движок, что у Obsidian: ввод с телефонной
 * клавиатуры, автозамена, выделение и отмена работают так, как ждёт система.
 * Сами возможности разложены по components/notebook/*, здесь — их сборка.
 *
 * Хранится по-прежнему markdown, знак в знак: редактор ничего не переписывает
 * сам, только показывает. Старые описания открываются как были.
 */

// Текст, пришедший снаружи (отмена в редакторе узла, откат), — не правка
// человека: его не надо ни отдавать обратно, ни класть в историю отмены.
const external = Annotation.define();

const formatKeymap = [
  { key: "Mod-b", run: (v) => wrap(v, "**") },
  { key: "Mod-i", run: (v) => wrap(v, "*") },
  { key: "Mod-e", run: (v) => wrap(v, "`") },
  { key: "Mod-u", run: (v) => wrap(v, "~~") },
  { key: "Mod-Shift-h", run: (v) => wrap(v, "==") },
  { key: "Mod-Shift-k", run: (v) => wrap(v, "[[", "]]") },
  { key: "Mod-Shift-l", run: (v) => prefixLines(v, "- ") },
  { key: "Mod-Shift-t", run: (v) => prefixLines(v, "- [ ] ") },
  { key: "Mod-Shift-q", run: (v) => prefixLines(v, "> ") },
  { key: "Mod-Enter", run: toggleTask },
  { key: "Tab", run: (v) => indentList(v, 1), shift: (v) => indentList(v, -1) },
  ...[1, 2, 3, 4, 5, 6].map((n) => ({ key: `Mod-${n}`, run: (v) => heading(v, n) })),
  // Esc — закрыть поиск, а без него — выйти из правки, не закрывая панель.
  { key: "Escape", run: (v) => { if (!closeSearchPanel(v)) v.contentDOM.blur(); return true; } },
];

const SOURCE_KEY = "bluegem:mdSource";
const preview = new Compartment();
const numbers = new Compartment();
const dressed = (ctx) => [headingGutter, livePreview(ctx), tables(ctx)];

const MarkdownEditor = forwardRef(function MarkdownEditor(
  {
    value,
    onChange,
    nodes = [],
    onOpenNode,
    onCreateNode,
    peekNode,
    onPaste,
    placeholder,
    className = "",
    listClassName = "",
    toolbar = true,
    toolbarScroll = false,
    large = false,
    // Что стоит над текстом и прокручивается вместе с ним (название записи).
    header = null,
    // Где стоял курсор: Map «ключ → позиция», одна на панель и блокнот.
    carets,
    caretKey,
    autoFocus = false,
    onView,
  },
  ref
) {
  const tr = useT();
  const mobile = useIsMobile();
  const prefs = useNotebookPrefs();
  const hostRef = useRef(null);
  const rootRef = useRef(null);
  const panelsRef = useRef(null);
  const viewRef = useRef(null);
  const emitted = useRef(value || "");
  const [focused, setFocused] = useState(false);
  const [source, setSource] = useState(() => {
    try { return localStorage.getItem(SOURCE_KEY) === "1"; } catch { return false; }
  });

  // Всё, что меняется без пересоздания редактора: узлы, обработчики.
  const ctx = useRef({ byTitle: new Map(), nodes: [], follow: () => {}, peek: () => null });
  const handlers = useRef({});
  handlers.current = { onChange, onPaste, onView };
  const byTitle = useMemo(() => {
    const map = new Map();
    for (const n of nodes) if (n.title) map.set(n.title.trim().toLowerCase(), n.id);
    return map;
  }, [nodes]);
  const idOf = (title) => byTitle.get(String(title || "").trim().toLowerCase());
  ctx.current.byTitle = byTitle;
  ctx.current.nodes = nodes;
  ctx.current.follow = (title) => {
    const id = idOf(title);
    if (id) onOpenNode?.(id);
    else if (title) onCreateNode?.(title);
  };
  ctx.current.peek = (title) => {
    const id = idOf(title);
    return id ? (peekNode?.(id) || nodes.find((n) => n.id === id)) : null;
  };

  const showNumbers = !mobile && prefs.numbers;

  // Редактор — один на всё время жизни компонента.
  useEffect(() => {
    const doc = value || "";
    const kept = carets?.get(caretKey);
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc,
        selection: { anchor: Math.min(kept ?? doc.length, doc.length) },
        extensions: [
          history(),
          EditorView.lineWrapping,
          notebookLanguage(),
          revealTracking,
          pointer(ctx),
          Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "[", "{"] } }])),
          closeBrackets(),
          EditorView.inputHandler.of(surroundSelection),
          Prec.high(keymap.of([...formatKeymap, ...markdownKeymap])),
          keymap.of([
            ...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap,
          ]),
          autocompletion({
            override: [wikiCompletion(ctx), slashCompletion(tr, startCompletion)],
            icons: false,
            activateOnTyping: true,
            addToOptions: [optionBadge],
          }),
          search(tr),
          panels({ topContainer: panelsRef.current }),
          mobile ? [] : [bubble, linkCard(ctx)],
          // Подсказки — в корне страницы: внутри шторки у предков есть
          // transform, и position: fixed отсчитывался бы не от экрана.
          tooltips({ parent: document.body, position: "fixed" }),
          numbers.of(showNumbers ? numbered() : []),
          large && !mobile ? sections() : [],
          preview.of(source ? [] : dressed(ctx)),
          cmPlaceholder(placeholder || tr("md.placeholder")),
          EditorView.contentAttributes.of({
            spellcheck: "true", autocorrect: "on", autocapitalize: "sentences", "data-testid": "md-input",
          }),
          // Телефон: курсор не должен прятаться под панелью кнопок над
          // клавиатурой. Запас снизу у самого поля (см. markdown-editor.css)
          // той же высоты — иначе нижние строки короткого поля считались бы
          // «за краем», и подсказка [[узлов]] у них не показывалась.
          EditorView.scrollMargins.of((v) => (
            v.hasFocus && document.documentElement.classList.contains("sw-is-mobile") ? { bottom: 64 } : null
          )),
          EditorView.updateListener.of((u) => {
            if (u.focusChanged) setFocused(u.view.hasFocus);
            if (u.selectionSet || u.docChanged) carets?.set(caretKey, u.state.selection.main.head);
            if (u.selectionSet || u.docChanged || u.geometryChanged || u.focusChanged) handlers.current.onView?.(u.view);
            if (!u.docChanged) return;
            if (u.transactions.some((t) => t.annotation(external))) return;
            const text = u.state.doc.toString();
            emitted.current = text;
            handlers.current.onChange?.(text);
          }),
          EditorView.domEventHandlers({
            paste: (e) => { handlers.current.onPaste?.(e); return e.defaultPrevented; },
          }),
        ],
      }),
    });
    viewRef.current = view;
    if (autoFocus) {
      view.focus();
      if (kept != null) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "center" }) });
    }
    handlers.current.onView?.(view);
    return () => { view.destroy(); viewRef.current = null; };
    // eslint-disable-next-line
  }, []);

  // Текст пришёл извне (другой узел, откат правки) — заменяем целиком.
  useEffect(() => {
    const view = viewRef.current;
    const next = value || "";
    if (!view || next === emitted.current) return;
    emitted.current = next;
    const head = Math.min(view.state.selection.main.head, next.length);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection: { anchor: head },
      annotations: [external.of(true), Transaction.addToHistory.of(false)],
    });
  }, [value]);

  // Номера строк убираются и возвращаются без пересоздания редактора: сузили
  // окно до телефонной раскладки или переключили в меню вида.
  useEffect(() => {
    viewRef.current?.dispatch({ effects: numbers.reconfigure(showNumbers ? numbered() : []) });
  }, [showNumbers]);

  // Названия узлов сменились — перекрасить [[ссылки]] (есть такой узел или нет).
  useEffect(() => { viewRef.current?.dispatch({ effects: refresh.of(null) }); }, [byTitle]);

  // Кегль и ширина строки меняют высоты — редактору надо перемерить строки.
  useEffect(() => { viewRef.current?.requestMeasure(); }, [prefs]);

  useImperativeHandle(ref, () => ({
    /** Курсор в текст: на позицию `pos`, а без неё — в конец. */
    focus: (pos) => {
      const view = viewRef.current;
      if (!view) return;
      view.focus();
      const end = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(pos ?? end, end) }, scrollIntoView: true });
    },
    element: () => rootRef.current,
    view: () => viewRef.current,
  }), []);

  const toggleSource = () => {
    const next = !source;
    setSource(next);
    try { localStorage.setItem(SOURCE_KEY, next ? "1" : "0"); } catch { /* приватный режим */ }
    viewRef.current?.dispatch({ effects: preview.reconfigure(next ? [] : dressed(ctx)) });
  };

  const act = (fn) => () => { const v = viewRef.current; if (v) { haptic("tick"); fn(v); } };
  const tools = [
    { id: "h", icon: Heading, title: `${tr("md.heading")} · Ctrl+1…6`, run: (v) => heading(v, "cycle") },
    { id: "b", icon: Bold, title: `${tr("md.bold")} · Ctrl+B`, run: (v) => wrap(v, "**") },
    { id: "i", icon: Italic, title: `${tr("md.italic")} · Ctrl+I`, run: (v) => wrap(v, "*") },
    { id: "s", icon: Strikethrough, title: `${tr("md.strike")} · Ctrl+U`, run: (v) => wrap(v, "~~") },
    { id: "mark", icon: Highlighter, title: `${tr("md.highlight")} · Ctrl+Shift+H`, run: (v) => wrap(v, "=="), desktop: true },
    { id: "ul", icon: List, title: `${tr("md.bullet")} · Ctrl+Shift+L`, run: (v) => prefixLines(v, "- ") },
    { id: "ol", icon: ListOrdered, title: tr("md.numbered"), run: (v) => prefixLines(v, "1. ") },
    { id: "task", icon: CheckSquare, title: `${tr("md.task")} · Ctrl+Enter`, run: (v) => prefixLines(v, "- [ ] ") },
    { id: "q", icon: Quote, title: `${tr("md.quote")} · Ctrl+Shift+Q`, run: (v) => prefixLines(v, "> ") },
    { id: "wiki", label: "[[ ]]", title: `${tr("md.nodeLink")} · Ctrl+Shift+K`, run: (v) => wrap(v, "[[", "]]") },
    { id: "code", icon: Code2, title: `${tr("md.code")} · Ctrl+E`, run: (v) => wrap(v, "`") },
    { id: "link", icon: Link2, title: tr("md.link"), run: insertLink, desktop: true },
    { id: "table", icon: Table2, title: tr("md.table"), run: (v) => insertTable(v, tr), desktop: true },
    { id: "hr", icon: Minus, title: tr("md.hr"), run: (v) => insertBlock(v, "---"), desktop: true },
  ];
  // Кнопка не должна забирать фокус у текста: иначе выделение уже потеряно,
  // а на телефоне ещё и прячется клавиатура.
  const keep = (e) => e.preventDefault();

  const SourceIcon = source ? FileText : Code2;
  const classes = [
    "sw-lmd",
    large ? "is-large" : "",
    showNumbers ? "has-numbers" : "",
    !mobile && prefs.rules ? "has-rules" : "",
    prefs.wide ? "is-wide" : "",
    source ? "is-source" : "",
    className,
  ].filter(Boolean).join(" ");

  return (
    <div
      ref={rootRef}
      className={classes}
      style={large ? { "--lmd-fs": `${prefs.size}px` } : undefined}
      data-testid="markdown-editor"
    >
      {toolbar && !mobile && (
        <div
          className={`sw-lmd-tools ${toolbarScroll ? "is-scroll" : ""}`}
          onMouseDown={keep}
        >
          {tools.map((b) => (
            <button
              key={b.id}
              type="button"
              title={b.title}
              data-testid={`md-tool-${b.id}`}
              onClick={act(b.run)}
              className="sw-lmd-tool"
            >
              {b.icon ? <b.icon className="w-3.5 h-3.5" /> : b.label}
            </button>
          ))}
          <button
            type="button"
            data-testid="md-source-toggle"
            title={tr(source ? "md.document" : "md.source")}
            onClick={toggleSource}
            className={`sw-lmd-tool is-source-toggle ${source ? "is-on" : ""}`}
          >
            <SourceIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Место для поиска — обёрткой: своему контейнеру CodeMirror навязывает
          position: relative !important, и панель вставала бы не туда. */}
      <div className="sw-lmd-panels"><div ref={panelsRef} /></div>

      <div
        className={`sw-lmd-scroll ${listClassName}`}
        // Поля и номера слева: щелчок выделяет строку, протяжка — несколько.
        onMouseDown={(e) => {
          const view = viewRef.current;
          if (view && !e.defaultPrevented && e.target.closest(".cm-gutters")) selectLines(view, e.nativeEvent);
        }}
      >
        {header}
        <div ref={hostRef} className="sw-lmd-host" />
      </div>

      {/* Телефон: кнопки оформления — над клавиатурой, пока пишут. Справа
          «Готово» прячет клавиатуру и показывает текст собранным. */}
      {mobile && focused && createPortal(
        <div className="sw-lmd-kbar" data-testid="md-keyboard-bar" onPointerDown={keep} onMouseDown={keep}>
          <div className="sw-lmd-kbar-scroll">
            {tools.filter((b) => !b.desktop).map((b) => (
              <button key={b.id} type="button" onClick={act(b.run)} aria-label={b.title} className="sw-lmd-kbtn">
                {b.icon ? <b.icon className="w-[19px] h-[19px]" /> : <span className="text-[13px] font-semibold">{b.label}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="sw-lmd-kdone"
            data-testid="md-done"
            onClick={() => viewRef.current?.contentDOM.blur()}
          >
            <Check className="w-[18px] h-[18px]" />
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
});

export default MarkdownEditor;
