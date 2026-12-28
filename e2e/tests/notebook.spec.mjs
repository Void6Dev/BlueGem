import { test, expect } from "@playwright/test";
import { apiFor, openRu } from "./helpers.mjs";

const api = apiFor("http://127.0.0.1:8197");

const TEXT = [
  "## Дорога",
  "Герои идут к башне, где ждёт [[Анна]].",
  "- первый пункт",
  "- второй пункт",
  "## Башня",
  "Дверь заперта, ключ у стражника.",
].join("\n");

/** Три карточки в ряд: Анна, Борис и запись с текстом. */
async function world(page, description = TEXT) {
  const p = await api("POST", "/projects", { name: "Блокнот", lang: "ru" });
  const add = (title, x, extra) => api("POST", `/projects/${p.id}/nodes`, {
    title, typeId: "character", position: { x, y: 0 }, ...extra,
  });
  const anna = await add("Анна", 0);
  const boris = await add("Борис", 340);
  const note = await add("Сессия", 680, { typeId: "note", description });
  await openRu(page, `/project/${p.id}`);
  const card = (n) => page.locator(`.react-flow__node[data-id="${n.id}"]`);
  await card(note).waitFor();
  // Вид подгоняется под узлы анимацией: мерить координаты до её конца нельзя.
  await expect.poll(async () => {
    const a = await card(note).boundingBox();
    await page.waitForTimeout(120);
    const b = await card(note).boundingBox();
    return a.x === b.x && a.width === b.width;
  }).toBe(true);
  return { p, anna, boris, note, card };
}

const textOf = async (note, p) => (await api("GET", `/projects/${p.id}/graph`)).nodes.find((n) => n.id === note.id).description;

async function openNotebook(page, { note, card }) {
  await card(note).click();
  await page.keyboard.press("Control+Shift+e");
  const book = page.getByTestId("desc-fullscreen");
  await expect(book.locator(".cm-content")).toBeVisible();
  return book;
}

async function drag(page, from, to, options) {
  await page.mouse.move(...from);
  await page.mouse.down(options);
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 5 });
  await page.mouse.move(...to, { steps: 5 });
  await page.mouse.up(options);
}

const selected = (page) => page.evaluate(() => window.getSelection().toString());

test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
});

test.afterEach(async ({ page }) => {
  expect(page.errors, "ошибки на странице").toEqual([]);
});

test("холст: левая кнопка выделяет рамкой, правая и средняя двигают", async ({ page }) => {
  const { anna, boris, note, card } = await world(page);
  const a = await card(anna).boundingBox();
  const b = await card(boris).boundingBox();
  const picked = page.locator(".react-flow__node.selected");

  // Рамка вокруг двух первых карточек, без Shift.
  await drag(page, [a.x - 30, a.y - 40], [b.x + b.width / 2, b.y + b.height + 30]);
  await expect(picked).toHaveCount(2);
  expect((await card(anna).boundingBox()).x, "холст стоит на месте").toBeCloseTo(a.x, 0);

  // Правый щелчок по выделенной карточке — меню всего выделения.
  await card(anna).click({ button: "right" });
  await expect(page.getByTestId("context-menu")).toContainText("2");
  await page.keyboard.press("Escape");

  // За одну карточку едут обе.
  await drag(page, [a.x + a.width / 2, a.y + 12], [a.x + a.width / 2, a.y + 92]);
  await expect.poll(async () => Math.round((await card(boris).boundingBox()).y - b.y)).toBeGreaterThan(40);

  // Ctrl+щелчок добавляет карточку к выделению.
  await card(note).click({ modifiers: ["Control"], position: { x: 20, y: 12 } });
  await expect(picked).toHaveCount(3);

  for (const button of ["middle", "right"]) {
    const before = (await card(note).boundingBox()).x;
    await drag(page, [a.x - 30, a.y - 60], [a.x + 50, a.y - 60], { button });
    await expect.poll(async () => Math.round((await card(note).boundingBox()).x - before)).toBe(80);
    await expect(page.getByTestId("context-menu")).toHaveCount(0);
  }

  // Щелчок по пустому месту снимает выделение, правый — открывает меню холста.
  await page.mouse.click(a.x - 30, a.y - 60);
  await expect(picked).toHaveCount(0);
  await page.mouse.click(a.x - 30, a.y - 60, { button: "right" });
  await expect(page.getByTestId("ctx-new-here")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.dblclick(a.x - 30, a.y - 60);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
});

test("правка с карточки: двойной щелчок ставит курсор на слово, Enter — в конец", async ({ page }) => {
  const w = await world(page, "Герои идут к башне.");
  const word = await w.card(w.note).locator(".sw-node-md").evaluate((el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const at = walk.currentNode.data.indexOf("идут");
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(walk.currentNode, at);
      range.setEnd(walk.currentNode, at + 4);
      const r = range.getBoundingClientRect();
      return [r.left + 1, r.top + r.height / 2];
    }
    return null;
  });
  await page.mouse.dblclick(...word);
  await expect(page.getByTestId("md-input")).toBeFocused();
  await page.keyboard.type("не ");
  await expect.poll(() => textOf(w.note, w.p)).toBe("Герои не идут к башне.");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("md-input")).toHaveCount(0);
  await w.card(w.note).click();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("md-input")).toBeFocused();
  await page.keyboard.type(" Ночь.");
  await expect.poll(() => textOf(w.note, w.p)).toBe("Герои не идут к башне. Ночь.");
});

test("блокнот: выделение протяжкой, по номерам строк и панель над ним", async ({ page }) => {
  const w = await world(page);
  const book = await openNotebook(page, w);
  const line = (n) => book.locator(".cm-line").nth(n).boundingBox();

  // Протяжка левой кнопкой по тексту, начатая на [[ссылке]]: выделяет, а не переходит.
  const link = await book.locator('[data-wiki="Анна"]').boundingBox();
  await drag(page, [link.x + 4, link.y + link.height / 2], [link.x - 120, link.y + link.height / 2]);
  expect((await selected(page)).length).toBeGreaterThan(5);
  await expect(page.getByTestId("notebook-title")).toHaveValue("Сессия");
  await expect(page.getByTestId("md-bubble")).toBeVisible();

  // Номера: щелчок — строка, протяжка — несколько.
  const [third, fourth] = [await line(2), await line(3)];
  const gutter = await book.locator(".cm-lineNumbers").boundingBox();
  const x = gutter.x + gutter.width / 2;
  await drag(page, [x, third.y + third.height / 2], [x, fourth.y + fourth.height / 2]);
  expect(await selected(page)).toContain("первый пункт");
  expect(await selected(page)).toContain("второй пункт");

  await page.mouse.click(x, third.y + third.height / 2);
  await page.getByTestId("md-bubble-bold").click();
  await expect.poll(() => textOf(w.note, w.p)).toContain("- **первый пункт**\n- второй пункт");
});

test("блокнот: структура, переход по ссылке и назад, Esc", async ({ page }) => {
  const w = await world(page);
  const book = await openNotebook(page, w);
  await expect(page.getByTestId("notebook-heading")).toHaveText(["Дорога", "Башня"]);

  // Щелчок в конце текста: ссылка собрана, по ней можно перейти.
  await book.locator(".cm-line").last().click();
  await book.locator('.is-link[data-wiki="Анна"]').click();
  await expect(page.getByTestId("notebook-title")).toHaveValue("Анна");
  await page.getByTestId("notebook-back").click();
  await expect(page.getByTestId("notebook-title")).toHaveValue("Сессия");

  await page.getByTestId(`notebook-note-${w.boris.id}`).click();
  await expect(page.getByTestId("notebook-title")).toHaveValue("Борис");
  await page.keyboard.press("Escape");
  await expect(book).toHaveCount(0);
});

test("блокнот: таблица правится по ячейкам", async ({ page }) => {
  const w = await world(page, "| Имя | Роль |\n| --- | --- |\n| Анна | маг |");
  const book = await openNotebook(page, w);
  const cell = (r, c) => book.locator(`[data-r="${r}"][data-c="${c}"]`);

  await cell(1, 1).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" огня");
  // Tab из последней ячейки заводит новый ряд, Shift+Tab выделяет прежнюю.
  await page.keyboard.press("Tab");
  await expect(cell(2, 0)).toBeFocused();
  await page.keyboard.type("Борис");
  await expect.poll(() => textOf(w.note, w.p)).toBe("| Имя | Роль |\n| --- | --- |\n| Анна | маг огня |\n| Борис |  |");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("вор");
  await expect(cell(1, 1)).toHaveText("вор");

  // Esc — в текст под таблицей, и набранное там не становится её рядом.
  await page.keyboard.press("Escape");
  await page.keyboard.type("Дальше");
  await expect.poll(() => textOf(w.note, w.p)).toBe("| Имя | Роль |\n| --- | --- |\n| Анна | вор |\n| Борис |  |\n\nДальше");
  await expect(book).toBeVisible();
});
