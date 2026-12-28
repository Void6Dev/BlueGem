import { plainText } from "@/lib/search";

/** Заголовки текста для «Структуры»: [{ line, level, text }], строки с единицы. */
export function outlineOf(text) {
  const out = [];
  let fence = null;
  String(text || "").split("\n").forEach((line, i) => {
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    // Решётка внутри блока кода — это код, а не заголовок.
    if (mark && (!fence || line.trim().startsWith(fence))) { fence = fence ? null : mark; return; }
    if (fence) return;
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    // Решётка впереди — чтобы plainText снял её, а не «1. » из самого заголовка.
    if (h && h[2]) out.push({ line: i + 1, level: h[1].length, text: plainText(`# ${h[2]}`).replace(/==/g, "").trim() });
  });
  return out;
}

/** Слова, знаки и минуты чтения — без значков разметки. */
export function textStats(text) {
  const clean = plainText(String(text || ""));
  const words = clean.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length || 0;
  return { words, chars: String(text || "").length, minutes: Math.max(1, Math.round(words / 180)) };
}
