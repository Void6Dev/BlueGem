// Большой граф на холсте: линии должны идти там же, где их провёл бы React
// Flow, а карточки — менять ступень порциями и не теряться.
import {
  distToLine, edgeLine, flatten, halfway, handlesFor, parsePath,
} from "@/lib/edgeGeometry";
import { estimateCardHeight } from "@/lib/cardSize";
import {
  LOD_FULL, LOD_HEAD, LOD_ICON, LOD_LIGHT, createCardLod,
} from "@/components/canvas/cardLod";

const A = { x: 0, y: 0, w: 260, h: 100 };
const B = { x: 600, y: 300, w: 260, h: 200 };

describe("геометрия связей", () => {
  test("путь SVG разбирается на команды, и повтор координат — та же команда", () => {
    expect(parsePath("M 1,2 L 3,-4")).toEqual([0, 1, 2, 1, 3, -4]);
    expect(parsePath("M0 0 10 10L20,5Q 30,5 30,15")).toEqual([0, 0, 0, 1, 10, 10, 1, 20, 5, 2, 30, 5, 30, 15]);
    expect(parsePath("M0,0 C1,2 3,4 5e-1,.5")).toEqual([0, 0, 0, 3, 1, 2, 3, 4, 0.5, 0.5]);
  });

  test("концы — у внешнего края точек связи; без стороны связь идёт к левой", () => {
    const line = edgeLine(A, B, { sourceHandle: "r", targetHandle: "l", shape: "straight" });
    expect(line.pts[0]).toEqual({ x: 268, y: 50 });
    expect(line.pts[line.pts.length - 1]).toEqual({ x: 592, y: 400 });
    expect(edgeLine(A, B, { shape: "straight" }).pts[0]).toEqual({ x: -8, y: 50 });
  });

  test("точки связи, отданные React Flow, стоят там же, где концы линий", () => {
    const right = handlesFor(260, 100).find((h) => h.id === "r");
    const left = handlesFor(260, 100).find((h) => h.id === "l");
    expect(right.x + right.width).toBe(268);
    expect(left.x).toBe(-8);
    expect(right.y + right.height / 2).toBe(50);
  });

  test.each(["smoothstep", "step", "default", "straight"])("форма %s: рамка вмещает путь, стрелка смотрит в цель", (shape) => {
    const line = edgeLine(A, B, { sourceHandle: "r", targetHandle: "l", shape });
    for (const p of line.pts) {
      expect(p.x).toBeGreaterThanOrEqual(line.x1);
      expect(p.x).toBeLessThanOrEqual(line.x2);
      expect(p.y).toBeGreaterThanOrEqual(line.y1);
      expect(p.y).toBeLessThanOrEqual(line.y2);
    }
    expect(Math.cos(line.ang)).toBeGreaterThan(0);
    expect(distToLine(line.mid, line.pts)).toBeLessThan(0.5);
  });

  test("у связи с опорами конец держится за сторону, обращённую к опоре", () => {
    const line = edgeLine(A, B, { sourceHandle: "l", targetHandle: "l", points: [{ x: 400, y: 50 }] });
    expect(line.pts).toEqual([{ x: 260, y: 50 }, { x: 400, y: 50 }, { x: 600, y: 400 }]);
    expect(line.mid).toEqual({ x: 400, y: 50 });
  });

  test("середина ломаной — по длине, а не по числу точек", () => {
    expect(halfway(flatten(parsePath("M0,0 L10,0 L100,0")))).toEqual({ x: 50, y: 0 });
  });
});

describe("оценка высоты карточки", () => {
  const base = { title: "Имя" };
  test("растёт с содержимым, но описание ограничено строками вёрстки", () => {
    const empty = estimateCardHeight(base, { cardMode: "detailed" });
    const some = estimateCardHeight({ ...base, description: "Коротко" }, { cardMode: "detailed" });
    const long = estimateCardHeight({ ...base, description: "слово ".repeat(300) }, { cardMode: "detailed" });
    const longer = estimateCardHeight({ ...base, description: "слово ".repeat(900) }, { cardMode: "detailed" });
    expect(some).toBeGreaterThan(empty);
    expect(long).toBeGreaterThan(some);
    expect(longer).toBe(long);
    expect(estimateCardHeight(base, { cardMode: "compact" })).toBeLessThan(empty);
  });
});

describe("очередь детализации", () => {
  let frames;
  let now;
  const realRaf = window.requestAnimationFrame;
  beforeEach(() => {
    frames = [];
    now = 0;
    window.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  });
  afterEach(() => { window.requestAnimationFrame = realRaf; });
  const step = (ms = 16) => { now += ms; const run = frames; frames = []; run.forEach((fn) => fn(now)); };

  function put(lod, count) {
    const seen = new Map();
    for (let i = 0; i < count; i += 1) {
      const id = `n${i}`;
      const start = lod.initial(id);
      seen.set(id, start);
      lod.mount(id, start, (next) => seen.set(id, next), false);
    }
    return seen;
  }
  const at = (seen, lod) => [...seen.values()].filter((x) => x === lod).length;

  test("маленький граф: карточка сразу такая, какой должна быть", () => {
    const lod = createCardLod();
    lod.update(0.4, 10);
    expect(at(put(lod, 10), LOD_HEAD)).toBe(10);
  });

  test("большой граф собирается порциями, а не одним кадром", () => {
    const lod = createCardLod();
    lod.expect(true);
    lod.update(1, 100);
    const seen = put(lod, 100);
    expect(at(seen, LOD_LIGHT)).toBe(100);
    step();
    const first = at(seen, LOD_FULL);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(25);
    for (let i = 0; i < 30; i += 1) step();
    expect(at(seen, LOD_FULL)).toBe(100);
  });

  test("граф назван большим — карточки рождаются рисунком, даже если кадр успел пройти", () => {
    const lod = createCardLod();
    lod.expect(true);
    lod.update(0.15, 0);
    expect(at(put(lod, 1000), LOD_LIGHT)).toBe(1000);
    for (let i = 0; i < 5; i += 1) step();
    expect(frames.length).toBe(0);
  });

  test("тесный кадр и дальний зум отдают карточки рисунку, у границы вид не мигает", () => {
    const lod = createCardLod();
    lod.expect(true);
    lod.update(0.5, 300);
    expect(lod.light).toBe(true);
    lod.update(0.5, 200);
    expect(lod.light).toBe(true);
    lod.update(0.5, 100);
    expect(lod.light).toBe(false);
    lod.update(0.5, 200);
    expect(lod.light).toBe(false);
    lod.update(0.2, 5);
    expect(lod.light).toBe(true);
  });

  test("карточка под курсором оживает сразу и возвращается в рисунок", () => {
    const lod = createCardLod();
    lod.expect(true);
    lod.update(0.2, 1000);
    const seen = put(lod, 3);
    lod.setHot("n1");
    expect(seen.get("n1")).toBe(LOD_ICON);
    expect(lod.isReal("n1")).toBe(true);
    lod.setHot("n2");
    expect(seen.get("n1")).toBe(LOD_LIGHT);
    expect(seen.get("n2")).toBe(LOD_ICON);
  });
});
