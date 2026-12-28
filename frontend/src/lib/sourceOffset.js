/**
 * Где в исходном тексте то место, по которому щёлкнули в собранном.
 *
 * Собранный markdown своих координат не хранит, поэтому ищем по словам: берём
 * кусок текста вокруг щелчка и находим его в исходнике. Не нашлось (щёлкнули
 * мимо слов или кусок порезан разметкой) — undefined, курсор встанет в конец.
 */
export function findOffset(source, text, at) {
  for (const span of [40, 16, 0]) {
    let from = Math.max(0, at - span);
    let to = Math.min(text.length, at + span);
    if (!span) {
      while (from > 0 && /\S/.test(text[from - 1])) from -= 1;
      while (to < text.length && /\S/.test(text[to])) to += 1;
    }
    const piece = text.slice(from, to);
    if (!piece.trim()) continue;
    const hit = source.indexOf(piece);
    if (hit >= 0) return hit + at - from;
  }
  return undefined;
}

export function sourceOffset(event, source) {
  const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = range?.startContainer;
  if (!source || node?.nodeType !== Node.TEXT_NODE) return undefined;
  return findOffset(source, node.data, range.startOffset);
}
