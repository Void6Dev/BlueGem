import { outlineOf, textStats } from "@/lib/outline";
import { findOffset } from "@/lib/sourceOffset";
import { cellsText, parseTable, serializeTable } from "@/components/notebook/tableModel";

describe("структура текста", () => {
  test("заголовки с номерами строк, без значков разметки", () => {
    expect(outlineOf("# Глава\nтекст\n### 1. **Бой** с [[Анна|Анной]] ##\n#нет")).toEqual([
      { line: 1, level: 1, text: "Глава" },
      { line: 3, level: 3, text: "1. Бой с Анной" },
    ]);
  });

  test("решётка внутри блока кода — не заголовок", () => {
    expect(outlineOf("```\n# код\n```\n## Дальше").map((h) => h.text)).toEqual(["Дальше"]);
  });

  test("пустой текст", () => {
    expect(outlineOf(null)).toEqual([]);
    expect(textStats("").words).toBe(0);
  });

  test("слова считаются без разметки, дефис слово не рвёт", () => {
    expect(textStats("## Кто-то\n- [ ] **идёт** домой").words).toBe(3);
  });
});

describe("место щелчка в исходнике", () => {
  test("слово после разметки", () => {
    const source = "Герои **идут** к башне у реки.";
    expect(findOffset(source, " к башне у реки.", 3)).toBe(source.indexOf("башне"));
  });

  test("не нашлось — undefined", () => {
    expect(findOffset("текст", "другое", 2)).toBeUndefined();
  });
});

describe("таблица", () => {
  const text = "| Имя | Роль |\n| :-- | --- |\n| Анна | маг\\|вор |\n| Борис |";

  test("ячейки знают своё место в тексте", () => {
    const { rows, delim } = parseTable(text);
    expect(delim).toEqual([":--", "---"]);
    for (const cell of rows.flat()) expect(text.slice(cell.from, cell.to)).toBe(cell.text);
    expect(rows[1][1].text).toBe("маг\\|вор");
  });

  test("короткий ряд дополняется, запись обратно ровная", () => {
    const { rows, delim } = parseTable(text);
    expect(serializeTable(cellsText(rows, 2), delim))
      .toBe("| Имя | Роль |\n| :-- | --- |\n| Анна | маг\\|вор |\n| Борис |  |");
  });

  test("без крайних палочек", () => {
    expect(cellsText(parseTable("a | b\n--- | ---\n1 | 2").rows, 2)).toEqual([["a", "b"], ["1", "2"]]);
  });

  test("в пустую ячейку пишут после пробела", () => {
    const row = "| a |  |";
    const [, empty] = parseTable(row).rows[0];
    expect(`${row.slice(0, empty.from)}x${row.slice(empty.to)}`).toBe("| a | x |");
  });
});
