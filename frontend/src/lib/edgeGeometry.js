// Геометрия связи: где у линии концы, каким путём она идёт, где у неё середина
// и далеко ли до неё от курсора. Чистые функции — ими пользуются и ребро в DOM
// (GradientEdge), и холст, на котором большой граф рисуется целиком
// (components/canvas). Путь обязан быть один и тот же: наведённая связь
// подменяется живой, и при разнице хоть в пиксель линия дёргалась бы под
// курсором.
import {
  Position, getBezierPath, getSmoothStepPath, getStraightPath,
} from "@xyflow/react";

// Точка связи: кружок 10×10, вынесенный на 3 единицы за край карточки
// (.react-flow__handle в index.css). Линия начинается от внешнего края кружка.
const HANDLE = 10;
const HANDLE_OUT = 3;
const REACH = HANDLE_OUT + HANDLE / 2;

/**
 * Точки связи карточки числами — теми же, что React Flow снял бы с DOM.
 *
 * Отданные явно, они избавляют от замера: иначе React Flow обязан один раз
 * отрисовать каждую карточку проекта, чтобы узнать, где у неё концы, и до тех
 * пор держит в DOM все до единой. Порядок важен — без указанной стороны связь
 * цепляется к первой точке, то есть к левой.
 */
const handleCache = new Map();
export function handlesFor(w, h) {
  const key = `${w}|${h}`;
  const had = handleCache.get(key);
  if (had) return had;
  const y = h / 2 - HANDLE / 2;
  const box = { width: HANDLE, height: HANDLE, y };
  const out = [];
  for (const [id, x, position] of [["l", -REACH, Position.Left], ["r", w + REACH - HANDLE, Position.Right]]) {
    out.push({ id, type: "target", position, x, ...box }, { id, type: "source", position, x, ...box });
  }
  if (handleCache.size > 5000) handleCache.clear();
  handleCache.set(key, out);
  return out;
}

/** Путь одного участка в выбранной форме. */
export function segment(sx, sy, tx, ty, sourcePosition, targetPosition, shape) {
  const args = {
    sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, sourcePosition, targetPosition,
  };
  if (shape === "straight") return getStraightPath(args)[0];
  // Названия форм пришли из настроек и повторяют штатные типы React Flow:
  // default — это безье. Без этой ветки две кнопки из четырёх рисовали одно и
  // то же, и выбор формы выглядел сломанным.
  if (shape === "default" || shape === "bezier") return getBezierPath(args)[0];
  return getSmoothStepPath({ ...args, borderRadius: shape === "step" ? 0 : 12 })[0];
}

/** Свести путь к точкам: сегменты между изломами считаются по очереди. */
export function buildPath({ points, sx, sy, tx, ty, sourcePosition, targetPosition, shape }) {
  if (!points.length) return segment(sx, sy, tx, ty, sourcePosition, targetPosition, shape);

  // Через изломы ведём прямыми: кривая между заданными руками точками виляет
  // мимо них и выглядит как ошибка, а не как намерение.
  const all = [{ x: sx, y: sy }, ...points, { x: tx, y: ty }];
  return all.map((p, i) => (i ? `L ${p.x},${p.y}` : `M ${p.x},${p.y}`)).join(" ");
}

/** Середина пути с изломами — под ней рисуем подпись. */
export function midpoint(points, sx, sy, tx, ty) {
  if (!points.length) return { x: (sx + tx) / 2, y: (sy + ty) / 2 };
  const i = Math.floor((points.length - 1) / 2);
  if (points.length % 2) return points[i];
  return { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 };
}

/**
 * Куда цеплять конец связи, у которой есть опоры: сторону узла выбираем по
 * направлению на ближайшую опору. Пока конец держался за ту точку, за которую
 * связь когда-то провели, линия к опоре по другую сторону ныряла под карточку —
 * видимая часть обрывалась у её края, и связь выглядела недотянутой.
 */
export function sideAnchor(rect, toward) {
  if (!rect) return null;
  const left = toward.x < rect.x + rect.w / 2;
  return {
    x: left ? rect.x : rect.x + rect.w,
    y: rect.y + rect.h / 2,
    pos: left ? Position.Left : Position.Right,
  };
}

/** Расстояние от точки до отрезка. */
export function distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Конец связи у карточки: сторона по имени точки, без имени — левая. */
function anchor(rect, handle) {
  const right = handle === "r";
  return {
    x: right ? rect.x + rect.w + REACH : rect.x - REACH,
    y: rect.y + rect.h / 2,
    pos: right ? Position.Right : Position.Left,
  };
}

const TOKEN = /[MLQC]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
export const M = 0, L = 1, Q = 2, C = 3;
const KIND = { M, L, Q, C };
const ARITY = [2, 2, 4, 6];

/** Строка пути SVG → плоский список команд: [вид, координаты…, вид, …]. */
export function parsePath(d) {
  const out = [];
  let kind = M;
  let left = 0;
  for (const t of d.match(TOKEN) || []) {
    const k = KIND[t];
    if (k !== undefined) { kind = k; left = 0; continue; }
    // Повтор координат без буквы — та же команда ещё раз; после M идёт линия.
    if (!left) { out.push(kind); left = ARITY[kind]; if (kind === M) kind = L; }
    out.push(Number(t));
    left -= 1;
  }
  return out;
}

/** Провести путь в текущем контуре холста, со сдвигом. */
export function tracePath(ctx, cmds, ox = 0, oy = 0) {
  for (let i = 0; i < cmds.length;) {
    const k = cmds[i];
    if (k === M) ctx.moveTo(cmds[i + 1] + ox, cmds[i + 2] + oy);
    else if (k === L) ctx.lineTo(cmds[i + 1] + ox, cmds[i + 2] + oy);
    else if (k === Q) {
      ctx.quadraticCurveTo(cmds[i + 1] + ox, cmds[i + 2] + oy, cmds[i + 3] + ox, cmds[i + 4] + oy);
    } else {
      ctx.bezierCurveTo(cmds[i + 1] + ox, cmds[i + 2] + oy, cmds[i + 3] + ox, cmds[i + 4] + oy,
        cmds[i + 5] + ox, cmds[i + 6] + oy);
    }
    i += ARITY[k] + 1;
  }
}

/** Путь ломаной: по ней ищем середину, рамку и близость к курсору. */
export function flatten(cmds) {
  const pts = [];
  let x = 0, y = 0;
  for (let i = 0; i < cmds.length;) {
    const k = cmds[i];
    const c = cmds.slice(i + 1, i + 1 + ARITY[k]);
    if (k === Q || k === C) {
      const steps = k === Q ? 3 : 14;
      for (let s = 1; s <= steps; s += 1) {
        const t = s / steps, u = 1 - t;
        pts.push(k === Q
          ? { x: u * u * x + 2 * u * t * c[0] + t * t * c[2], y: u * u * y + 2 * u * t * c[1] + t * t * c[3] }
          : {
            x: u ** 3 * x + 3 * u * u * t * c[0] + 3 * u * t * t * c[2] + t ** 3 * c[4],
            y: u ** 3 * y + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t ** 3 * c[5],
          });
      }
    } else pts.push({ x: c[0], y: c[1] });
    x = c[c.length - 2];
    y = c[c.length - 1];
    i += ARITY[k] + 1;
  }
  return pts;
}

/** Точка на половине длины ломаной. */
export function halfway(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let left = total / 2;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1], b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len >= left && len > 0) return { x: a.x + ((b.x - a.x) * left) / len, y: a.y + ((b.y - a.y) * left) / len };
    left -= len;
  }
  return pts[0] || { x: 0, y: 0 };
}

export function distToLine(p, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i += 1) best = Math.min(best, distToSegment(p, pts[i - 1], pts[i]));
  return best;
}

/**
 * Готовая линия между двумя карточками: команды рисования, ломаная, рамка,
 * середина и направление стрелки.
 *
 * @param a, b прямоугольники карточек {x, y, w, h} в координатах холста
 */
export function edgeLine(a, b, { sourceHandle, targetHandle, points = [], shape }) {
  const s = points.length ? sideAnchor(a, points[0]) : anchor(a, sourceHandle);
  const t = points.length ? sideAnchor(b, points[points.length - 1]) : anchor(b, targetHandle);
  const cmds = parsePath(buildPath({
    points, sx: s.x, sy: s.y, tx: t.x, ty: t.y, sourcePosition: s.pos, targetPosition: t.pos, shape,
  }));
  const pts = flatten(cmds);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of pts) {
    if (p.x < x1) x1 = p.x;
    if (p.x > x2) x2 = p.x;
    if (p.y < y1) y1 = p.y;
    if (p.y > y2) y2 = p.y;
  }
  // Стрелка смотрит туда, куда линия приходит: берём последний ненулевой шаг.
  let ang = t.pos === Position.Left ? 0 : Math.PI;
  for (let i = pts.length - 1; i > 0; i -= 1) {
    const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y;
    if (Math.hypot(dx, dy) > 0.01) { ang = Math.atan2(dy, dx); break; }
  }
  return {
    cmds, pts, x1, y1, x2, y2, tx: t.x, ty: t.y, ang,
    mid: points.length ? midpoint(points, s.x, s.y, t.x, t.y) : halfway(pts),
  };
}
