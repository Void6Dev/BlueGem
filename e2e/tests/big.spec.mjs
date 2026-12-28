// Большой граф: карточки и связи рисует холст (frontend/src/components/canvas),
// а в DOM живёт только то, что под рукой. Здесь проверяется, что человек этой
// подмены не замечает: всё берётся мышью, переносится, выделяется, удаляется и
// возвращается так же, как на десятке карточек.
import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { apiFor, palette } from "./helpers.mjs";

const api = apiFor("http://127.0.0.1:8197");
const COLS = 20;
const STEP = { x: 330, y: 260 };

async function grid(count = 320) {
  const id = (i) => `big-${i}`;
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: id(i), title: `Дом ${i}`, typeId: ["character", "location", "note"][i % 3],
    position: { x: (i % COLS) * STEP.x, y: Math.floor(i / COLS) * STEP.y },
    description: i % 2 ? "Стоит у дороги, окна на север." : "",
  }));
  const edges = [];
  for (let i = 0; i < count; i += 1) {
    if ((i + 1) % COLS && i + 1 < count) edges.push({ id: `e-${i}`, source: id(i), target: id(i + 1), sourceHandle: "r", targetHandle: "l" });
  }
  const p = await api("POST", "/projects/import", { name: "Город", project: { settings: {} }, nodes, edges });
  const graph = await api("GET", `/projects/${p.id}/graph`);
  const byTitle = new Map(graph.nodes.map((n) => [n.title, n]));
  return { p, graph, node: (i) => byTitle.get(`Дом ${i}`) };
}

/** Открыть проект с заданным видом: x, y — сдвиг холста, z — масштаб. */
async function open(page, p, view) {
  await page.addInitScript(([id, v]) => {
    localStorage.setItem("bluegem:lang", "ru");
    localStorage.setItem("bluegem:view", JSON.stringify({ [id]: v }));
  }, [p.id, { x: view.x, y: view.y, zoom: view.z }]);
  await page.goto(`/project/${p.id}`);
  await page.waitForSelector(".react-flow__node", { state: "attached" });
  await expect.poll(() => page.getByTestId("graph-canvas").evaluate((c) => c.width)).toBeGreaterThan(0);
}

/** Точка холста → точка экрана при нынешнем виде. */
async function onScreen(page, x, y) {
  return page.evaluate(([fx, fy]) => {
    const box = document.querySelector(".react-flow").getBoundingClientRect();
    const m = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")).transform);
    return { x: box.left + m.e + fx * m.a, y: box.top + m.f + fy * m.a };
  }, [x, y]);
}
const middle = (page, n, dx = 130, dy = 40) => onScreen(page, n.position.x + dx, n.position.y + dy);

/** Есть ли в этой точке экрана рисунок. */
const painted = (page, at) => page.evaluate(({ x, y }) => {
  for (const c of document.querySelectorAll(".sw-graph-canvas")) {
    if (!c.width) continue;
    const r = c.getBoundingClientRect();
    const px = Math.round((x - r.left) * (c.width / r.width)), py = Math.round((y - r.top) * (c.height / r.height));
    if (c.getContext("2d").getImageData(px, py, 1, 1).data[3] > 200) return true;
  }
  return false;
}, at);

const place = async (p, title) => (await api("GET", `/projects/${p.id}/graph`)).nodes.find((n) => n.title === title).position;

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Перенос начинается там, где мышь сошла с места: первый шаг — как у руки,
  // короткий, иначе он весь ушёл бы на порог.
  await page.mouse.move(from.x + 2, from.y + 2);
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
});
test.afterEach(async ({ page }) => {
  expect(page.errors, "ошибки на странице").toEqual([]);
});

const FAR = { x: 40, y: 80, z: 0.15 };
const NEAR = { x: 60, y: 80, z: 0.7 };

test("издали карточки рисует холст, а под курсором стоит настоящая", async ({ page }) => {
  const { p, node } = await grid();
  await open(page, p, FAR);
  await expect(page.locator(".sw-node-light")).toHaveCount(320);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  const at = await middle(page, node(45));
  await expect.poll(() => painted(page, at)).toBe(true);

  await page.mouse.move(at.x, at.y);
  const card = page.locator(`.react-flow__node[data-id="${node(45).id}"]`);
  await expect(card.locator(".sw-node-plate-title")).toHaveText("Дом 45");
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId("node-preview")).toContainText("Дом 45");
});

test("издали карточка переносится, и рисунок уходит вместе с ней", async ({ page }) => {
  const { p, node } = await grid();
  await open(page, p, FAR);
  const n = node(45);
  const from = await middle(page, n);
  await expect.poll(() => painted(page, from)).toBe(true);
  // Ниже последнего ряда пусто: туда и несём.
  const to = { x: from.x + 30, y: (await onScreen(page, 0, 16 * STEP.y + 120)).y };
  expect(await painted(page, to)).toBe(false);
  await drag(page, from, to);
  await expect.poll(async () => Math.round((await place(p, "Дом 45")).y)).toBeGreaterThan(16 * STEP.y);
  await expect.poll(() => painted(page, to)).toBe(true);
  const now = await place(p, "Дом 45");
  expect(now.x - n.position.x).toBeCloseTo((30 - 2) / FAR.z, 0);

  await page.mouse.move(700, 30);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await place(p, "Дом 45")).y).toBe(n.position.y);
  await expect.poll(() => painted(page, to)).toBe(false);
});

test("рамка берёт карточки, куча едет вместе, удаление возвращается со связями", async ({ page }) => {
  const { p, node, graph } = await grid();
  await open(page, p, FAR);
  const a = await onScreen(page, -60, -60);
  const b = await onScreen(page, 5 * STEP.x - 50, 3 * STEP.y - 30);
  await drag(page, a, b);
  await expect(page.getByTestId("selection-bar")).toContainText("15");

  const from = await middle(page, node(22));
  await drag(page, from, { x: from.x + 15, y: from.y + 45 });
  await expect.poll(async () => Math.round((await place(p, "Дом 0")).y)).toBeGreaterThan(200);
  const [first, held, other] = await Promise.all([place(p, "Дом 0"), place(p, "Дом 22"), place(p, "Дом 6")]);
  expect(held.x - node(22).position.x).toBeCloseTo(first.x - node(0).position.x, 0);
  expect(held.y - node(22).position.y).toBeCloseTo(first.y - node(0).position.y, 0);
  expect(other).toEqual(node(6).position);
  await expect(page.getByTestId("selection-bar")).toContainText("15");

  const count = async () => { const g = await api("GET", `/projects/${p.id}/graph`); return [g.nodes.length, g.edges.length]; };
  await page.keyboard.press("Delete");
  // Пять карточек в ряду — пять связей: четыре между ними и одна наружу.
  await expect.poll(count).toEqual([305, graph.edges.length - 15]);
  await page.keyboard.press("Control+z");
  await expect.poll(count).toEqual([320, graph.edges.length]);
});

test("связь на холсте оживает под курсором: панель, меню, удаление", async ({ page }) => {
  const { p, node, graph } = await grid();
  await open(page, p, NEAR);
  const next = await page.locator(`.react-flow__node[data-id="${node(2).id}"] > *`).boundingBox();
  const own = await page.locator(`.react-flow__node[data-id="${node(1).id}"] > *`).boundingBox();
  const at = { x: (own.x + own.width + next.x) / 2, y: (own.y + own.height / 2 + next.y + next.height / 2) / 2 };
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);

  const link = graph.edges.find((e) => e.source === node(1).id);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator(`.react-flow__edge[data-id="${link.id}"]`)).toHaveCount(1);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(`.react-flow__edge[data-id="${link.id}"].selected`)).toHaveCount(1);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.getByTestId("ctx-del-edge").click();
  await expect.poll(async () => (await api("GET", `/projects/${p.id}/graph`)).edges.length).toBe(graph.edges.length - 1);
  await page.mouse.move(at.x, at.y + 3);
  await expect(page.locator(`.react-flow__edge[data-id="${link.id}"]`)).toHaveCount(0);
});

test("новую связь тянут от карточки к карточке", async ({ page }) => {
  const { p, node, graph } = await grid();
  await open(page, p, NEAR);
  const from = page.locator(`.react-flow__node[data-id="${node(0).id}"]`);
  await expect(from.locator(".sw-node-title")).toHaveText("Дом 0");
  await from.hover();
  const handle = await from.locator(".react-flow__handle-right").first().boundingBox();
  const to = page.locator(`.react-flow__node[data-id="${node(21).id}"]`);
  const target = await to.locator(".react-flow__handle-left").first().boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 30, target.y + 20, { steps: 8 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await api("GET", `/projects/${p.id}/graph`)).edges
    .some((e) => e.source === node(0).id && e.target === node(21).id)).toBe(true);
  expect((await api("GET", `/projects/${p.id}/graph`)).edges).toHaveLength(graph.edges.length + 1);
});

test("картинка холста снимает весь граф, а не то, что в кадре", async ({ page }, info) => {
  const { p } = await grid(200);
  await open(page, p, NEAR);
  await palette(page, "картинка холста (SVG)");
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60_000 }), page.keyboard.press("Enter")]);
  const out = info.outputPath("big.svg");
  await dl.saveAs(out);
  const svg = fs.readFileSync(out, "utf8");
  for (const i of [0, 19, 100, 199]) expect(svg).toContain(`>Дом ${i}<`);
  expect(svg.match(/data-testid="canvas-node-/g)).toHaveLength(200);
  expect(svg.match(/class="react-flow__edge /g)).toHaveLength(190);
  // После снимка граф снова рисует холст.
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect.poll(() => page.getByTestId("graph-canvas").evaluate((c) => c.width)).toBeGreaterThan(0);
});
