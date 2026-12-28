import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

/**
 * Разметка блокнота: GFM плюс ==выделение==, как в просмотре (lib/miniMarkdown).
 *
 * Убраны две старые формы, которых в просмотре тоже нет: заголовок
 * подчёркиванием (строка «---» под абзацем превращала сам абзац в заголовок) и
 * код отступом в четыре пробела (абзац с красной строкой становился кодом).
 */

const EQ = 61;
const delim = { resolve: "Highlight", mark: "HighlightMark" };

const highlight = {
  defineNodes: ["Highlight", "HighlightMark"],
  parseInline: [{
    name: "Highlight",
    parse(cx, next, pos) {
      if (next !== EQ || cx.char(pos + 1) !== EQ || cx.char(pos + 2) === EQ) return -1;
      const before = cx.slice(Math.max(cx.offset, pos - 1), pos);
      const after = cx.slice(pos + 2, Math.min(cx.end, pos + 3));
      const open = after !== "" && !/\s/.test(after);
      const close = before !== "" && !/\s/.test(before);
      return cx.addDelimiter(delim, pos, pos + 2, open, close);
    },
    after: "Emphasis",
  }],
};

export const notebookLanguage = () => markdown({
  base: markdownLanguage,
  extensions: [highlight, { remove: ["SetextHeading", "IndentedCode"] }],
  completeHTMLTags: false,
  // Клавиши разметки подключает сам редактор — вместе со своими.
  addKeymap: false,
});
