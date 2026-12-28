import { useEffect, useMemo, useRef, useState } from "react";
import { TextField } from "@/components/ui/text-field";
import { motion } from "framer-motion";
import { Search, CornerDownLeft } from "lucide-react";
import { NodeIcon } from "@/components/NodeIcon";
import { useT } from "@/lib/i18n";
import { scrollWithin } from "@/lib/scrollWithin";
import { useSlidingThumb } from "@/lib/useSlidingThumb";
import { rankNodes } from "@/lib/search";
import { useBackHandler, useIsMobile } from "@/lib/platform";

/**
 * Ctrl+K palette: one input that reaches every node and every command.
 * `commands` — [{ id, label, hint, icon: LucideComponent, run }]
 * `nodes`    — [{ id, title, subtitle, body, color, icon }]; body — описание и
 *              характеристики плоским текстом: по нему ищется «в глубину»
 */
export default function CommandPalette({ open, onClose, commands = [], nodes = [] }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  // Строки въезжают лесенкой только при открытии: на каждой букве запроса
  // список пересобирается, и лесенка на каждый символ рябила бы.
  const typedRef = useRef(false);
  useBackHandler(onClose, open);
  const mobile = useIsMobile();

  useEffect(() => {
    if (open) {
      setQ("");
      setCursor(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (s) => !needle || (s || "").toLowerCase().includes(needle);
    const cmd = commands.filter((c) => match(c.label) || match(c.hint)).map((c) => ({ ...c, kind: "cmd" }));
    const nds = rankNodes(nodes, needle, 40)
      .map((n) => ({ ...n, kind: "node", label: n.title || t("common.untitled") }));
    // While typing, content matters more than commands.
    return needle ? [...nds, ...cmd] : [...cmd, ...nds];
    // t в зависимостях: при смене языка список пересобирается.
  }, [q, commands, nodes, t]);

  useEffect(() => { setCursor(0); }, [q]);

  useEffect(() => {
    // Только свой список: scrollIntoView заодно двигает и корневой экран.
    scrollWithin(listRef.current, listRef.current?.querySelector('[data-active="true"]'), "nearest", "auto");
  }, [cursor]);

  // Подсветка строки — один ползунок, который скользит за мышью и стрелками.
  useSlidingThumb(listRef, [cursor, open], '[data-active="true"]');

  if (!open) return null;

  const choose = (item) => {
    onClose();
    item?.run?.();
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, items.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(items[cursor]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <div
      className="sw-palette-host sw-overlay-in fixed inset-0 z-[90] flex items-start justify-center pt-[12vh] px-4 bg-black/45 backdrop-blur-sm"
      onClick={onClose}
      data-testid="command-palette"
    >
      <motion.div
        // На телефоне палитра во весь экран: расфокус и масштаб такой
        // площади на слабом видеочипе стоили бы кадров — только подъём.
        initial={mobile ? { opacity: 0, y: 24 } : { opacity: 0, y: -14, scale: 0.96, filter: "blur(4px)" }}
        animate={mobile ? { opacity: 1, y: 0 } : { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
        transition={{ duration: mobile ? 0.26 : 0.32, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-xl border sw-border-c sw-panel overflow-hidden"
      >
        <div className="flex items-center gap-2 px-4 py-3 border-b sw-border-c">
          <Search className="w-4 h-4 sw-text-dim shrink-0" />
          <TextField
            ref={inputRef}
            data-testid="command-palette-input"
            value={q}
            onChange={(e) => { typedRef.current = true; setQ(e.target.value); }}
            onKeyDown={onKeyDown}
            placeholder={t("palette.placeholder")}
            className="flex-1 bg-transparent outline-none text-sm placeholder:text-[var(--sw-text-dim)]"
          />
          <kbd>Esc</kbd>
          {/* На телефоне Esc нет — закрыть можно кнопкой или системной «назад». */}
          <button type="button" onClick={onClose} className="sw-palette-close" data-testid="command-palette-close">
            {t("common.cancel")}
          </button>
        </div>

        <div ref={listRef} className="sw-palette-list sw-thumb-host max-h-[52vh] overflow-y-auto py-2">
          <span className="sw-thumb" aria-hidden="true" />
          {items.length === 0 && (
            <p className="px-4 py-6 text-center text-sm sw-text-dim">{t("common.nothingFound")}</p>
          )}
          {items.map((item, i) => {
            const Icon = item.icon;
            return (
              <button
                key={`${item.kind}-${item.id}`}
                data-active={i === cursor}
                data-testid={`palette-item-${item.id}`}
                onMouseEnter={() => setCursor(i)}
                onClick={() => choose(item)}
                className={`w-full flex items-center gap-3 px-4 py-2 text-left ${!typedRef.current && i < 12 ? "sw-palette-enter" : ""}`}
                style={{
                  background: i === cursor ? "var(--sw-hover)" : "transparent",
                  animationDelay: !typedRef.current && i < 12 ? `${60 + i * 22}ms` : undefined,
                }}
              >
                {item.kind === "node" ? (
                  <span className="w-5 h-5 rounded flex items-center justify-center shrink-0" style={{ background: item.color }}>
                    <NodeIcon name={item.iconName} className="w-3 h-3 text-white" />
                  </span>
                ) : (
                  <span className="w-5 h-5 rounded flex items-center justify-center shrink-0 border sw-border-c sw-text-dim">
                    {Icon ? <Icon className="w-3 h-3" /> : null}
                  </span>
                )}
                <span className="flex-1 min-w-0">
                  <span className="block text-sm truncate">{item.label}</span>
                  {item.snippet ? (
                    // Нашлось не в названии, а в тексте — показываем где.
                    <span className="block text-[11px] sw-text-dim truncate" data-testid="palette-snippet">
                      {item.snippet.before}
                      <mark className="sw-palette-mark">{item.snippet.match}</mark>
                      {item.snippet.after}
                    </span>
                  ) : item.subtitle && <span className="block text-[11px] sw-text-dim truncate">{item.subtitle}</span>}
                </span>
                {item.hint && <kbd>{item.hint}</kbd>}
                {i === cursor && <CornerDownLeft className="w-3.5 h-3.5 sw-text-dim shrink-0" />}
              </button>
            );
          })}
        </div>
      </motion.div>
    </div>
  );
}
