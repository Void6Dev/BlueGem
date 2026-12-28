import { EditorState } from "@codemirror/state";
import { search as cmSearch, searchKeymap as cmKeymap } from "@codemirror/search";

export { panels } from "@codemirror/view";
export { closeSearchPanel, openSearchPanel, searchPanelOpen } from "@codemirror/search";

// Несколько курсоров и переход к строке по номеру в блокноте ни к чему, а их
// сочетания (Ctrl+D, Ctrl+Shift+L) уже заняты дублированием и списком.
export const searchKeymap = cmKeymap.filter((b) => ["Mod-f", "F3", "Mod-g", "Escape"].includes(b.key));

/** Поиск и замена по тексту записи (Ctrl+F), с подписями на языке интерфейса. */
export const search = (tr) => [
  cmSearch({ top: true }),
  EditorState.phrases.of({
    Find: tr("notebook.find"),
    Replace: tr("notebook.replace"),
    next: "↓",
    previous: "↑",
    replace: tr("notebook.replaceOne"),
    "replace all": tr("notebook.replaceAll"),
    "match case": "Aa",
    close: tr("common.close"),
  }),
];
