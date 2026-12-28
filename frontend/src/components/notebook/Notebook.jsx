import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft, ArrowRight, Check, ChevronRight, FilePlus2, Link2, ListTree, Loader2, Minimize2,
  PanelLeft, PanelRight, Quote, Search, Type, X,
} from "lucide-react";
import { completionStatus } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import MarkdownEditor from "@/components/MarkdownEditor";
import { NodeIcon } from "@/components/NodeIcon";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Switch } from "@/components/ui/switch";
import { closeSearchPanel, openSearchPanel, searchPanelOpen } from "@/components/notebook/search";
import { SIZE, setNotebookPrefs, useNotebookPrefs } from "@/components/notebook/prefs";
import { hotkey } from "@/lib/hotkey";
import { useT } from "@/lib/i18n";
import { outlineOf, textStats } from "@/lib/outline";
import { scrollWithin } from "@/lib/scrollWithin";
import "@/components/notebook/notebook.css";

/**
 * Блокнот на весь экран — рабочее место для текста, по образцу Obsidian:
 * слева записи проекта, посередине документ, справа его структура и связи,
 * снизу счётчики. Между записями ходят, не закрывая блокнот: по [[ссылкам]],
 * списку слева или Ctrl+K, а Alt+← возвращает назад.
 *
 * Своих данных у него нет: черновик, автосохранение и связи ведёт панель узла.
 */

const typing = (el) => !!el?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])");
const above = () => document.querySelector(".sw-palette-host, .sw-menu, [data-testid=shortcuts-dialog]");

/**
 * Боковая панель. На широком окне открыта или нет — настройка, её помним. На
 * узком она ложится поверх листа, поэтому закрыта, пока не позвали, и
 * закрывается сама (ширины те же, что в notebook.css).
 */
function useSide(key, width) {
  const prefs = useNotebookPrefs();
  const media = useMemo(() => window.matchMedia(`(max-width: ${width}px)`), [width]);
  const narrow = useSyncExternalStore(
    useCallback((cb) => { media.addEventListener("change", cb); return () => media.removeEventListener("change", cb); }, [media]),
    () => media.matches,
  );
  const [over, setOver] = useState(false);
  const open = narrow ? over : prefs[key];
  return {
    open,
    toggle: () => (narrow ? setOver(!over) : setNotebookPrefs({ [key]: !open })),
    dismiss: () => setOver(false),
  };
}

/** Записи проекта по типам, с поиском. */
function Notes({ nodes, current, onOpen, onCreate }) {
  const tr = useT();
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState(() => new Set());
  const listRef = useRef(null);
  const needle = q.trim().toLowerCase();

  const groups = useMemo(() => {
    const map = new Map();
    for (const n of nodes) {
      if (needle && !(n.title || "").toLowerCase().includes(needle)) continue;
      const key = n.nodeType?.id || "";
      if (!map.has(key)) map.set(key, { key, type: n.nodeType, items: [] });
      map.get(key).items.push(n);
    }
    const byName = (a, b) => (a || "").localeCompare(b || "", undefined, { numeric: true });
    const out = [...map.values()].sort((a, b) => byName(a.type?.label, b.type?.label));
    for (const g of out) g.items.sort((a, b) => byName(a.title, b.title));
    return out;
  }, [nodes, needle]);

  useEffect(() => {
    scrollWithin(listRef.current, listRef.current?.querySelector("[aria-current]"), "nearest", "auto");
  }, [current]);

  const first = groups[0]?.items[0];
  const create = () => { onCreate(q.trim()); setQ(""); };
  return (
    <aside className="sw-nb-side is-left" data-testid="notebook-notes">
      <div className="sw-nb-find">
        <Search className="w-3.5 h-3.5" />
        <input
          value={q}
          data-testid="notebook-notes-search"
          placeholder={tr("notebook.filter")}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && needle) { e.preventDefault(); if (first) { onOpen(first.id); setQ(""); } else create(); }
            if (e.key === "Escape" && q) { e.preventDefault(); setQ(""); }
          }}
        />
        {q && <button type="button" onClick={() => setQ("")} title={tr("common.close")}><X className="w-3.5 h-3.5" /></button>}
        <button type="button" data-testid="notebook-new" onClick={create} title={tr("notebook.create")}>
          <FilePlus2 className="w-4 h-4" />
        </button>
      </div>
      <div ref={listRef} className="sw-nb-scroll sw-scroll-y">
        {groups.length === 0 && (
          <button type="button" className="sw-nb-empty" onClick={create}>{tr("notebook.createNamed", { title: q.trim() })}</button>
        )}
        {groups.map((g) => {
          const open = !!needle || !closed.has(g.key);
          return (
            <section key={g.key}>
              <button
                type="button"
                className="sw-nb-group"
                aria-expanded={open}
                onClick={() => setClosed((s) => {
                  const next = new Set(s);
                  if (!next.delete(g.key)) next.add(g.key);
                  return next;
                })}
              >
                <ChevronRight className="w-3 h-3" />
                <span style={{ color: g.type?.color }}><NodeIcon name={g.type?.icon} className="w-3.5 h-3.5" /></span>
                <span className="truncate">{g.type?.label || tr("node.noType")}</span>
                <small>{g.items.length}</small>
              </button>
              {open && g.items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  data-testid={`notebook-note-${n.id}`}
                  className="sw-nb-note"
                  aria-current={n.id === current || undefined}
                  title={n.title}
                  onClick={() => onOpen(n.id)}
                >
                  {n.title || tr("common.untitled")}
                </button>
              ))}
            </section>
          );
        })}
      </div>
    </aside>
  );
}

/** Структура текста, упоминания и связи открытой записи. */
function Aside({ outline, active, onJump, mentions, connections, onOpen }) {
  const tr = useT();
  const top = Math.min(...outline.map((h) => h.level));
  return (
    <aside className="sw-nb-side is-right sw-scroll-y" data-testid="notebook-aside">
      <h3><ListTree className="w-3.5 h-3.5" />{tr("notebook.outline")}</h3>
      {outline.length === 0 && <p className="sw-nb-hint">{tr("notebook.noOutline")}</p>}
      {outline.map((h) => (
        <button
          key={h.line}
          type="button"
          data-testid="notebook-heading"
          className="sw-nb-head"
          aria-current={h.line === active || undefined}
          style={{ paddingLeft: 10 + (h.level - top) * 14 }}
          onClick={() => onJump(h.line)}
        >
          {h.text}
        </button>
      ))}
      {mentions.length > 0 && (
        <>
          <h3><Quote className="w-3.5 h-3.5" />{tr("node.mentions")}<small>{mentions.length}</small></h3>
          {mentions.map((m) => (
            <button key={m.id} type="button" className="sw-nb-mention" onClick={() => onOpen(m.id)}>
              <b>{m.title || tr("common.untitled")}</b>
              <span>{m.snippet}</span>
            </button>
          ))}
        </>
      )}
      {connections.length > 0 && (
        <>
          <h3><Link2 className="w-3.5 h-3.5" />{tr("node.links")}<small>{connections.length}</small></h3>
          {connections.map((c) => (
            <button key={c.edgeId} type="button" className="sw-nb-conn" onClick={() => onOpen(c.id)}>
              {c.outgoing
                ? <ArrowRight className="w-3 h-3" style={{ color: c.color }} />
                : <ArrowLeft className="w-3 h-3" style={{ color: c.color }} />}
              <span className="truncate">{c.title || tr("common.untitled")}</span>
              {c.label && <small className="truncate">{c.label}</small>}
            </button>
          ))}
        </>
      )}
    </aside>
  );
}

/** «Аа» — кегль, ширина строки, номера и линии. */
function ViewMenu({ prefs }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    window.addEventListener("mousedown", close, true);
    return () => window.removeEventListener("mousedown", close, true);
  }, [open]);
  const size = (d) => setNotebookPrefs({ size: Math.min(SIZE.max, Math.max(SIZE.min, prefs.size + d)) });
  const row = (key) => (
    <label key={key} className="sw-nb-opt">
      {tr(`notebook.view.${key}`)}
      <Switch
        data-testid={`notebook-view-${key}`}
        checked={prefs[key]}
        onCheckedChange={(v) => setNotebookPrefs({ [key]: v })}
      />
    </label>
  );
  return (
    <div ref={ref} className="relative" onKeyDown={(e) => { if (open && e.key === "Escape") { e.preventDefault(); setOpen(false); } }}>
      <button
        type="button"
        data-testid="notebook-view"
        className={`sw-nb-btn ${open ? "is-on" : ""}`}
        title={tr("notebook.view.title")}
        onClick={() => setOpen((v) => !v)}
      >
        <Type className="w-4 h-4" />
      </button>
      {open && (
        <div className="sw-nb-pop" data-testid="notebook-view-menu" data-esc>
          <div className="sw-nb-opt">
            {tr("notebook.view.size")}
            <span className="sw-nb-size">
              <button type="button" onClick={() => size(-1)} disabled={prefs.size <= SIZE.min}>−</button>
              <b>{prefs.size}</b>
              <button type="button" onClick={() => size(1)} disabled={prefs.size >= SIZE.max}>+</button>
            </span>
          </div>
          {["wide", "numbers", "rules"].map(row)}
        </div>
      )}
    </div>
  );
}

export default function Notebook({
  nodeId, title, onTitle, type, status, statusLabel, editor, carets,
  mentions, connections, onOpenNode, onCreateNode, onOpenPalette, onClose,
}) {
  const tr = useT();
  const prefs = useNotebookPrefs();
  const left = useSide("left", 1000);
  const right = useSide("right", 1180);
  const dismissSides = () => { left.dismiss(); right.dismiss(); };
  const mdRef = useRef(null);
  const rootRef = useRef(null);
  const titleRef = useRef(null);
  const [selected, setSelected] = useState(0);
  const [topLine, setTopLine] = useState(1);
  const { value: text, nodes } = editor;

  const outline = useMemo(() => outlineOf(text), [text]);
  const stats = useMemo(() => textStats(text), [text]);
  const active = outline.findLast((h) => h.line <= topLine)?.line;

  /* ---------------- куда ходили ---------------- */

  const trail = useRef({ list: [nodeId], at: 0 });
  const wantTitle = useRef(false);
  const [, redraw] = useState(0);
  useEffect(() => {
    const t = trail.current;
    if (t.list[t.at] !== nodeId) {
      t.list = [...t.list.slice(0, t.at + 1), nodeId];
      t.at = t.list.length - 1;
    }
    setSelected(0);
    setTopLine(1);
    dismissSides();
    redraw((n) => n + 1);
    if (!wantTitle.current) return;
    // Только что созданная запись: сначала — как её зовут.
    wantTitle.current = false;
    titleRef.current?.focus();
    titleRef.current?.select();
    // eslint-disable-next-line
  }, [nodeId]);

  const known = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  const step = useCallback((d) => {
    const t = trail.current;
    // Удалённые записи в истории пропускаем.
    let at = t.at + d;
    while (t.list[at] && !known.has(t.list[at])) at += d;
    if (!t.list[at]) return;
    t.at = at;
    onOpenNode(t.list[at]);
  }, [known, onOpenNode]);

  const create = (name) => {
    wantTitle.current = true;
    onCreateNode(name || tr("notebook.untitled"));
  };

  /* ---------------- что видно и что выделено ---------------- */

  const onView = useCallback((view) => {
    const { main } = view.state.selection;
    setSelected(main.empty || !view.hasFocus ? 0 : textStats(view.state.sliceDoc(main.from, main.to)).words);
  }, []);

  useEffect(() => {
    const box = rootRef.current?.querySelector(".sw-lmd-scroll");
    if (!box) return undefined;
    let frame = 0;
    const read = () => {
      frame = 0;
      const view = mdRef.current?.view();
      if (!view) return;
      const y = box.getBoundingClientRect().top + 72 - view.documentTop;
      setTopLine(view.state.doc.lineAt(view.lineBlockAtHeight(Math.max(0, y)).from).number);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => { box.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [nodeId]);

  const jump = (n) => {
    const view = mdRef.current?.view();
    if (!view) return;
    const line = view.state.doc.line(Math.min(n, view.state.doc.lines));
    view.dispatch({
      selection: { anchor: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 20 }),
    });
    view.focus();
    dismissSides();
    setTopLine(n);
  };

  /* ---------------- клавиши ---------------- */

  // Слушаем на перехвате: под блокнотом живёт холст, и его клавиши (Delete,
  // «раскладка», «отменить») не должны срабатывать по невидимым карточкам.
  useEffect(() => {
    const onKey = (e) => {
      if (above()) return;
      const view = mdRef.current?.view();
      const mod = e.ctrlKey || e.metaKey;
      const key = hotkey(e);
      const take = (run) => { e.preventDefault(); e.stopPropagation(); run(); };
      if (e.key === "Escape") {
        // Сначала закрывается то, что открыто поверх текста, потом — блокнот.
        if (view && completionStatus(view.state) === "active") return;
        if (e.target.closest?.(".cm-md-grid") || document.querySelector("[data-esc]")) return;
        if (e.target.value && e.target.closest?.(".sw-nb-find")) return;
        take(() => {
          if (view && searchPanelOpen(view.state)) { closeSearchPanel(view); view.focus(); } else onClose();
        });
        return;
      }
      if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        take(() => step(e.key === "ArrowLeft" ? -1 : 1));
        return;
      }
      if (mod && key === "f" && view && !view.hasFocus) { take(() => openSearchPanel(view)); return; }
      if (mod && ["k", "s", "e"].includes(key)) return;
      if (!typing(e.target)) e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, step]);

  const { list, at } = trail.current;
  const toggle = (key, side, Icon) => (
    <button
      type="button"
      data-testid={`notebook-toggle-${key}`}
      className={`sw-nb-btn ${side.open ? "is-on" : ""}`}
      title={tr(`notebook.${key}`)}
      onClick={side.toggle}
    >
      <Icon className="w-4 h-4" />
    </button>
  );

  // Портал в body обязателен: у панели есть transform от framer, а он делает её
  // точкой отсчёта для fixed. Без AnimatePresence: в портале она доигрывала
  // исчезновение, но узел из DOM не убирала — оверлей ловил бы клики.
  return createPortal(
    <motion.div
      ref={rootRef}
      initial={{ opacity: 0, scale: 0.985 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="sw-nb sw-fullscreen"
      data-testid="desc-fullscreen"
    >
      <header className="sw-nb-bar">
        {toggle("left", left, PanelLeft)}
        <button type="button" data-testid="notebook-back" className="sw-nb-btn" disabled={at === 0} title={`${tr("notebook.back")} · Alt+←`} onClick={() => step(-1)}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <button type="button" data-testid="notebook-forward" className="sw-nb-btn" disabled={at >= list.length - 1} title={`${tr("notebook.forward")} · Alt+→`} onClick={() => step(1)}>
          <ArrowRight className="w-4 h-4" />
        </button>
        <span className="sw-nb-crumb">
          <span className="sw-nb-type" style={{ background: type?.color || "#64748b" }}>
            <NodeIcon name={type?.icon} className="w-3 h-3 text-white" />
          </span>
          <span className="sw-text-dim">{type?.label || tr("node.noType")}</span>
          <span className="opacity-40">/</span>
          <b className="truncate">{title || tr("common.untitled")}</b>
          <span className="sw-nb-status">
            {status === "saving" && <Loader2 className="w-3 h-3 animate-spin" />}
            {status === "saved" && <Check className="w-3 h-3 text-emerald-400" />}
            {statusLabel}
          </span>
        </span>
        <button type="button" data-testid="notebook-palette" className="sw-nb-jump" onClick={onOpenPalette}>
          <Search className="w-3.5 h-3.5" />{tr("notebook.jump")}<kbd>Ctrl K</kbd>
        </button>
        <ViewMenu prefs={prefs} />
        {toggle("right", right, PanelRight)}
        <button type="button" data-testid="desc-collapse-btn" className="sw-nb-btn" title={`${tr("node.collapse")} · Esc`} onClick={onClose}>
          <Minimize2 className="w-4 h-4" />
        </button>
      </header>

      <div className="sw-nb-body">
        {left.open && <Notes nodes={nodes} current={nodeId} onOpen={onOpenNode} onCreate={create} />}
        <main className="sw-nb-main" onMouseDown={dismissSides}>
          <MarkdownEditor
            key={nodeId}
            ref={mdRef}
            {...editor}
            large
            autoFocus={!wantTitle.current}
            carets={carets}
            caretKey={nodeId}
            onView={onView}
            header={(
              <AutoTextarea
                ref={titleRef}
                singleLine
                value={title}
                data-testid="notebook-title"
                placeholder={tr("common.untitled")}
                onChange={(e) => onTitle(e.target.value.replace(/\n/g, " "))}
                onKeyDown={(e) => {
                  // Из названия — сразу в начало текста, как в обычном документе.
                  const end = e.target.selectionEnd === e.target.value.length;
                  if (e.nativeEvent.isComposing || !(e.key === "Enter" || (e.key === "ArrowDown" && end))) return;
                  e.preventDefault();
                  mdRef.current?.focus(0);
                }}
                className="sw-nb-title"
              />
            )}
          />
        </main>
        {right.open && (
          <Aside
            outline={outline}
            active={active}
            onJump={jump}
            mentions={mentions}
            connections={connections}
            onOpen={onOpenNode}
          />
        )}
      </div>

      <footer className="sw-nb-foot" data-testid="notebook-stats">
        <span className="sw-nb-tips">{tr("notebook.tips")}</span>
        {selected > 0 && <b>{tr("notebook.selected", { count: selected })}</b>}
        <span>{tr("notebook.words", { count: stats.words })}</span>
        <span>{tr("notebook.chars", { count: stats.chars })}</span>
        <span>{tr("notebook.minutes", { count: stats.minutes })}</span>
      </footer>
    </motion.div>,
    document.body,
  );
}
