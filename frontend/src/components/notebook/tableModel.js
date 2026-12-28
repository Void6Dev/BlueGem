/** Таблица GFM: текст ↔ ячейки. Отдельно от редактора, чтобы проверять тестами. */

/** Ячейки одной строки с их местом в тексте. `\|` внутри ячейки — не граница. */
function cellsOf(line, base) {
  const edges = [-1];
  for (let i = 0; i < line.length; i += 1) if (line[i] === "|" && line[i - 1] !== "\\") edges.push(i);
  edges.push(line.length);
  if (edges.length > 2 && !line.slice(0, edges[1]).trim()) edges.shift();
  if (edges.length > 2 && !line.slice(edges[edges.length - 2] + 1).trim()) edges.pop();
  return edges.slice(0, -1).map((edge, k) => {
    const raw = line.slice(edge + 1, edges[k + 1]);
    const text = raw.trim();
    // Пустая ячейка: пишем после первого пробела — «| текст |», а не «|текст  |».
    const lead = text ? raw.length - raw.trimStart().length : Math.min(1, raw.length);
    const from = base + edge + 1 + lead;
    return { from, to: from + text.length, text };
  });
}

/** @returns {{rows: {from: number, to: number, text: string}[][], delim: string[]}} шапка — rows[0] */
export function parseTable(text) {
  const rows = [];
  let delim = [];
  let at = 0;
  text.split("\n").forEach((line, i) => {
    const cells = cellsOf(line, at);
    if (i === 1) delim = cells.map((c) => c.text || "---");
    else rows.push(cells);
    at += line.length + 1;
  });
  return { rows, delim };
}

/** Тексты ячеек прямоугольником: короткие ряды дополнены, лишнее отброшено. */
export function cellsText(rows, cols) {
  return rows.map((row) => Array.from({ length: cols }, (_, c) => row[c]?.text ?? ""));
}

export function serializeTable(rows, delim) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [line(rows[0]), line(delim), ...rows.slice(1).map(line)].join("\n");
}
