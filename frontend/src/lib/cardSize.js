// Высота карточки, которую ещё не рисовали.
//
// React Flow узнаёт размеры карточек замером: кладёт в DOM все до единой, даже
// те, что далеко за краем экрана, и только потом убирает лишние. На тысяче
// узлов это две секунды мёртвого окна на каждом открытии проекта. Поэтому до
// первого показа высоту считаем по содержимому, а точную карточка сообщит сама,
// как только попадёт в кадр.
//
// Числа — из вёрстки карточки (CustomNode.jsx и .sw-node-* в index.css).
// Сверено с живыми карточками: расходится, только если перенос строки пришёлся
// на самый край. Тогда связь встанет на место, когда карточка войдёт в кадр.

const WIDTH = 260;
// Поля тела и рамка карточки.
const PAD_X = 30;
const MD_LINE = 19.5;
// Отбивка между абзацами (.sw-md-compact p).
const MD_GAP = 4.8;
const MD_FONT = "400 12px 'Manrope Variable', sans-serif";
// Средняя ширина знака на случай, когда мерить нечем.
const CHAR = 6.3;

const widths = new Map();
const WIDTHS_MAX = 20000;
let pen;

/** Ширина слова. Слова повторяются, поэтому каждое меряем один раз. */
function wordWidth(word) {
  let w = widths.get(word);
  if (w !== undefined) return w;
  if (pen === undefined) {
    pen = typeof CanvasRenderingContext2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (pen) pen.font = MD_FONT;
  }
  w = pen ? pen.measureText(word).width : word.length * CHAR;
  if (widths.size > WIDTHS_MAX) widths.clear();
  widths.set(word, w);
  return w;
}

/** Забыть измеренное: шрифт доехал позже, чем спросили ширину. */
export function forgetWidths() { widths.clear(); }

// Знаки разметки места не занимают: [[Имя]], **жирный**, `код`, # заголовок.
const MARKS = /\*\*|__|~~|==|`|\[\[|\]\]|(?<!\w)[*_]|[*_](?!\w)|^\s*(?:#{1,6}|>)\s+/g;

/** Высота описания: строки с переносом по словам, но не больше предела. */
function textHeight(text, width, max) {
  const space = wordWidth(" ");
  let n = 0;
  let gaps = 0;
  let blank = false;
  for (const row of String(text).split("\n")) {
    if (n >= max) break;
    const words = row.replace(MARKS, "").split(/\s+/).filter(Boolean);
    if (!words.length) { blank = n > 0; continue; }
    if (blank) gaps += 1;
    blank = false;
    let x = 0;
    n += 1;
    for (const word of words) {
      const w = wordWidth(word);
      if (x && x + space + w > width) { n += 1; x = w; } else x += (x ? space : 0) + w;
      // Слово длиннее строки рвётся посередине.
      while (x > width) { n += 1; x -= width; }
      if (n > max) break;
    }
  }
  return Math.min(n, max) * MD_LINE + gaps * MD_GAP;
}

/** Ряды плашек-тегов: каждая — текст, точка и поля, с переносом по ширине. */
function tagRows(tags, width) {
  let rows = 1;
  let x = 0;
  for (const t of tags) {
    const w = String(t).length * 5.6 + 23;
    if (x && x + 4 + w > width) { rows += 1; x = w; } else x += (x ? 4 : 0) + w;
  }
  return rows;
}

export function estimateCardHeight(d, { cardMode, dateLines = [], crossLinks = 0, canvasLabel = "" } = {}) {
  const detailed = (cardMode || d.cardMode) !== "compact";
  const w = d.width || WIDTH;
  const inner = w - PAD_X;
  const fields = (d.fields || []).filter((f) => f.key);
  const tags = d.tags || [];
  // Рамка, шапка, поля тела и строка имени есть всегда.
  let h = 2 + (detailed ? 36 : 32) + 24 + (detailed ? 19 : 17);
  // Соседние отступы схлопываются в больший — как в вёрстке.
  let gap = 6;
  const put = (size, before = 0, after = 0) => { h += Math.max(gap, before) + size; gap = after; };

  if (detailed && d.image) h += (w - 2) * 0.75;
  if (detailed && (d.date || dateLines.length)) {
    const n = (d.date ? 1 : 0) + Math.min(2, dateLines.length) + (dateLines.length > 2 ? 1 : 0);
    put(n * 16 - 2, 0, 6);
  }
  if (d.description) {
    put(textHeight(d.description.slice(0, detailed ? 400 : 140), inner, detailed ? 3 : 2));
  }
  if (detailed && fields.length) put(Math.min(4, fields.length) * 16 - 2, 8);
  if (tags.length) {
    const limit = detailed ? 6 : 3;
    const shown = tags.slice(0, limit);
    if (tags.length > limit) shown.push(`+${tags.length - limit}`);
    put(tagRows(shown, inner) * 22 - 4, 8);
  }
  if (detailed && (fields.length || crossLinks || canvasLabel)) put(24, 10);
  return Math.round(h + gap);
}
