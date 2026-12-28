// Чем и как рисуется большой граф: краски, шрифты, значки, карточка и связь.
//
// Рисунок повторяет вёрстку карточки (CustomNode.jsx, .sw-node-* в index.css) —
// на одном холсте соседствуют нарисованные карточки и настоящие, и разницы
// между ними быть не должно. Цвета поэтому не продублированы, а сняты
// с невидимого образца, стоящего рядом в DOM: сменили тему или акцент —
// холст перекрасится сам.
import { tracePath } from "@/lib/edgeGeometry";

const PLATE_R = 18;
const CARD_R = 14;
// Полоса типа толщиной 3 внутри рамки: под каким углом её край ложится на скругление.
const RAIL = Math.asin((CARD_R - 4) / (CARD_R - 1));
const TITLE_LINES = 3;

/** Любая запись цвета (color-mix, oklab, переменная) → то, что поймёт любой холст. */
const dot = { ctx: null };
export function toRgba(css) {
  if (!dot.ctx) {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    dot.ctx = c.getContext("2d", { willReadFrequently: true });
  }
  const { ctx } = dot;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#000";
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgba(${r},${g},${b},${+(a / 255).toFixed(3)})`;
}

const num = (el, name) => Number(el.getAttribute(name)) || 0;

/** Значок lucide из живого SVG → контур для холста. */
function glyphPath(svg) {
  const path = new Path2D();
  for (const el of svg.children) {
    const tag = el.tagName.toLowerCase();
    if (tag === "path") path.addPath(new Path2D(el.getAttribute("d") || ""));
    else if (tag === "circle") {
      const r = num(el, "r");
      path.moveTo(num(el, "cx") + r, num(el, "cy"));
      path.arc(num(el, "cx"), num(el, "cy"), r, 0, Math.PI * 2);
    } else if (tag === "ellipse") {
      path.moveTo(num(el, "cx") + num(el, "rx"), num(el, "cy"));
      path.ellipse(num(el, "cx"), num(el, "cy"), num(el, "rx"), num(el, "ry"), 0, 0, Math.PI * 2);
    } else if (tag === "line") {
      path.moveTo(num(el, "x1"), num(el, "y1"));
      path.lineTo(num(el, "x2"), num(el, "y2"));
    } else if (tag === "rect") {
      path.roundRect(num(el, "x"), num(el, "y"), num(el, "width"), num(el, "height"), num(el, "rx"));
    } else if (tag === "polyline" || tag === "polygon") {
      const p = (el.getAttribute("points") || "").trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < p.length; i += 2) (i ? path.lineTo(p[i], p[i + 1]) : path.moveTo(p[i], p[i + 1]));
      if (tag === "polygon") path.closePath();
    }
  }
  return path;
}

/**
 * Краски и всё, что по ним собрано. Живёт до смены темы: engine выбрасывает
 * палитру целиком и заводит новую, а не чинит старую по частям.
 *
 * @param probe образец из CanvasLayer: .sw-node с карточкой, плашкой и подписями
 */
export function createPalette(probe) {
  const q = (name) => probe.querySelector(`[data-probe="${name}"]`);
  const ink = q("ink");
  const resolve = (expr) => {
    ink.style.color = expr;
    return toRgba(getComputedStyle(ink).color);
  };
  const face = (name) => {
    const cs = getComputedStyle(q(name));
    return `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  };

  probe.style.removeProperty("--node-color");
  const common = {
    surface: resolve("var(--sw-surface)"),
    mute: resolve("var(--sw-surface-2)"),
    text: resolve("var(--sw-text)"),
    dim: resolve("var(--sw-text-dim)"),
    accent: resolve("var(--sw-accent)"),
    edge: resolve("var(--sw-edge)"),
    border: resolve("var(--sw-border)"),
    cardBorder: resolve("color-mix(in srgb, var(--sw-border) 90%, transparent)"),
    rule: resolve("color-mix(in srgb, var(--sw-border) 75%, transparent)"),
    skeleton: resolve("color-mix(in srgb, var(--sw-text) 9%, transparent)"),
    hit: resolve("color-mix(in srgb, var(--sw-accent) 55%, transparent)"),
  };
  const fonts = {
    plate: face("plate-title"),
    title: face("title"),
    titleDetailed: face("title-detailed"),
    type: face("type"),
    badge: face("badge"),
    label: face("label"),
  };

  const tones = new Map();
  const glyphs = new Map();
  const sprites = new Map();
  const wraps = new Map();
  const widths = new Map();

  return {
    ...common,
    fonts,
    /** Краски карточки по цвету её типа. */
    tone(color) {
      let t = tones.get(color);
      if (t) return t;
      probe.style.setProperty("--node-color", color);
      const far = getComputedStyle(q("plate"));
      t = {
        fill: toRgba(far.backgroundColor),
        edge: toRgba(far.borderTopColor),
        tone: resolve("var(--node-tone)"),
        ring: resolve("color-mix(in srgb, var(--node-tone) 80%, transparent)"),
        type: resolve("color-mix(in srgb, var(--node-tone) 62%, var(--sw-text))"),
      };
      tones.set(color, t);
      return t;
    },
    /** Цвет, записанный у самой связи: переводим один раз. */
    ink(color) {
      let c = tones.get(`ink:${color}`);
      if (!c) { c = resolve(color); tones.set(`ink:${color}`, c); }
      return c;
    },
    /** Значок типа готовой картинкой: рисовать контур на каждую карточку втрое дороже. */
    badge(color, icon, size, glyph, radius, px) {
      const key = `${color}|${icon}|${size}|${px}`;
      let c = sprites.get(key);
      if (c) return c;
      if (sprites.size > 400) sprites.clear();
      let path = glyphs.get(icon);
      if (path === undefined) {
        const svg = probe.querySelector(`[data-glyph="${icon}"] svg`) || probe.querySelector('[data-glyph=""] svg');
        path = svg ? glyphPath(svg) : null;
        glyphs.set(icon, path);
      }
      c = document.createElement("canvas");
      c.width = px;
      c.height = px;
      const g = c.getContext("2d");
      g.scale(px / size, px / size);
      g.fillStyle = this.tone(color).tone;
      g.beginPath();
      g.roundRect(0, 0, size, size, radius);
      g.fill();
      if (path) {
        g.translate((size - glyph) / 2, (size - glyph) / 2);
        g.scale(glyph / 24, glyph / 24);
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.lineCap = "round";
        g.lineJoin = "round";
        g.stroke(path);
      }
      sprites.set(key, c);
      return c;
    },
    /** Имя в несколько строк; слово длиннее строки рвётся посреди. */
    wrap(ctx, text, width) {
      const key = `${width}|${text}`;
      let out = wraps.get(key);
      if (out) return out;
      if (wraps.size > 6000) wraps.clear();
      out = [];
      let line = "";
      const words = text.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length && out.length < TITLE_LINES; i += 1) {
        const next = line ? `${line} ${words[i]}` : words[i];
        if (ctx.measureText(next).width <= width) { line = next; continue; }
        if (line) { out.push(line); line = ""; i -= 1; continue; }
        let cut = words[i].length;
        while (cut > 1 && ctx.measureText(words[i].slice(0, cut)).width > width) cut -= 1;
        out.push(words[i].slice(0, cut));
        words[i] = words[i].slice(cut);
        if (words[i]) i -= 1;
      }
      if (line) out.push(line);
      if (out.length > TITLE_LINES || out.join("").length < words.join("").length) {
        out.length = Math.min(out.length, TITLE_LINES);
        out[out.length - 1] = `${out[out.length - 1].replace(/.$/, "")}…`;
      }
      wraps.set(key, out);
      return out;
    },
    /** Одна строка с многоточием; font — чтобы не путать замеры разных кеглей. */
    clip(ctx, text, width, font) {
      const key = `${font}|${width}|${text}`;
      let out = wraps.get(key);
      if (out !== undefined) return out;
      out = text;
      if (ctx.measureText(text).width > width) {
        let lo = 0, hi = text.length;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (ctx.measureText(`${text.slice(0, mid)}…`).width <= width) lo = mid; else hi = mid - 1;
        }
        out = lo ? `${text.slice(0, lo).trimEnd()}…` : "";
      }
      wraps.set(key, out);
      return out;
    },
    measure(ctx, text, font) {
      const key = `${font}|${text}`;
      let w = widths.get(key);
      if (w === undefined) { w = ctx.measureText(text).width; widths.set(key, w); }
      return w;
    },
  };
}

function box(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Кольцо найденной и выделенной карточки — общее для обоих видов. */
function rings(ctx, pal, tone, n, r) {
  if (n.selected || n.linking) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = tone.ring;
    box(ctx, n.x + 1.5, n.y + 1.5, n.w - 3, n.h - 3, r - 1.5);
    ctx.stroke();
  } else if (n.hit) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = pal.hit;
    box(ctx, n.x - 1, n.y - 1, n.w + 2, n.h + 2, r + 1);
    ctx.stroke();
  }
}

/** Плашка: дальний зум, карта вместо карточек (см. .is-far в index.css). */
export function paintPlate(ctx, pal, n, scale) {
  const t = pal.tone(n.color);
  ctx.fillStyle = t.fill;
  ctx.strokeStyle = n.selected || n.linkable ? t.tone : t.edge;
  ctx.lineWidth = 2;
  box(ctx, n.x + 1, n.y + 1, n.w - 2, n.h - 2, PLATE_R - 1);
  ctx.fill();
  ctx.stroke();

  ctx.font = pal.fonts.plate;
  const rows = pal.wrap(ctx, n.title, n.w - 40);
  const lineH = 38;
  const top = n.y + (n.h - 48 - 12 - rows.length * lineH) / 2;
  const cx = n.x + n.w / 2;
  ctx.drawImage(pal.badge(n.color, n.icon, 48, 26, 13, Math.ceil(48 * scale)), cx - 24, top, 48, 48);
  ctx.fillStyle = pal.text;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (n.untitled) ctx.globalAlpha *= 0.85;
  for (let i = 0; i < rows.length; i += 1) ctx.fillText(rows[i], cx, top + 60 + lineH * (i + 0.5) + 2);
  if (n.untitled) ctx.globalAlpha = n.alpha;
  rings(ctx, pal, t, n, PLATE_R);
}

// Где под шапкой и именем начинаются строчки-заглушки и с каким шагом идут.
// Повторено в .sw-node-skeleton (index.css).
const SKELETON_GAP = 17;

/** Карточка на среднем зуме: тип, имя и строчки на месте текста. */
export function paintHead(ctx, pal, n, scale) {
  const t = pal.tone(n.color);
  const { x, y, w, h, detailed } = n;
  ctx.fillStyle = pal.surface;
  ctx.strokeStyle = n.selected || n.linkable ? t.tone : pal.cardBorder;
  ctx.lineWidth = 1;
  box(ctx, x + 0.5, y + 0.5, w - 1, h - 1, CARD_R - 0.5);
  ctx.fill();
  ctx.stroke();

  // Рельс типа: сверху у подробной карточки, слева у компактной. Углы карточки
  // скруглены, и полоса обязана в них уложиться.
  ctx.fillStyle = t.tone;
  const r = CARD_R - 1;
  ctx.beginPath();
  if (detailed) {
    ctx.arc(x + CARD_R, y + CARD_R, r, Math.PI + RAIL, 1.5 * Math.PI);
    ctx.arc(x + w - CARD_R, y + CARD_R, r, 1.5 * Math.PI, 2 * Math.PI - RAIL);
  } else {
    ctx.arc(x + CARD_R, y + h - CARD_R, r, 0.5 * Math.PI + RAIL, Math.PI);
    ctx.arc(x + CARD_R, y + CARD_R, r, Math.PI, 1.5 * Math.PI - RAIL);
  }
  ctx.fill();

  const headH = detailed ? 36 : 32;
  const side = detailed ? 22 : 18;
  const left = x + 1 + (detailed ? 11 : 13);
  const midY = y + 1 + headH / 2;
  ctx.drawImage(
    pal.badge(n.color, n.icon, side, detailed ? 13 : 11, detailed ? 6 : 5, Math.ceil(side * scale)),
    left, midY - side / 2, side, side,
  );
  ctx.fillStyle = pal.rule;
  ctx.fillRect(x + 1, y + headH, w - 2, 1);

  ctx.textBaseline = "middle";
  let right = x + w - 11;
  ctx.font = pal.fonts.badge;
  for (const count of [n.crossLinks, n.degree]) {
    if (!count) continue;
    const text = String(count);
    const bw = pal.measure(ctx, text, "badge") + 26;
    ctx.fillStyle = pal.mute;
    box(ctx, right - bw, midY - 9, bw, 18, 5);
    ctx.fill();
    ctx.fillStyle = pal.dim;
    ctx.textAlign = "right";
    ctx.fillText(text, right - 6, midY + 0.5);
    right -= bw + 8;
  }
  ctx.textAlign = "left";
  if (n.type) {
    ctx.font = pal.fonts.type;
    ctx.letterSpacing = "1.3px";
    ctx.fillStyle = t.type;
    ctx.fillText(pal.clip(ctx, n.type, right - left - side - 8, "type"), left + side + 8, midY + 0.5);
    ctx.letterSpacing = "0px";
  }

  const titleFont = detailed ? "titleDetailed" : "title";
  const titleH = detailed ? 19 : 17;
  ctx.font = pal.fonts[titleFont];
  ctx.fillStyle = pal.text;
  if (n.untitled) ctx.globalAlpha *= 0.85;
  ctx.fillText(pal.clip(ctx, n.title, w - 30, titleFont), x + 15, y + headH + 13 + titleH / 2);
  if (n.untitled) ctx.globalAlpha = n.alpha;

  const from = y + headH + titleH + 28;
  const rows = Math.floor((y + h - 14 - from + (SKELETON_GAP - 5)) / SKELETON_GAP);
  if (rows > 0) {
    ctx.fillStyle = pal.skeleton;
    for (let i = 0; i < rows; i += 1) ctx.fillRect(x + 15, from + i * SKELETON_GAP, w - 30, 5);
  }
  rings(ctx, pal, t, n, CARD_R);
}

// Стрелка React Flow (MarkerType.ArrowClosed 16×16): размер идёт от толщины линии.
const ARROW = 16 / 20;

/** Пучок связей одного вида — одним контуром: так холст платит за обводку раз. */
export function paintEdges(ctx, bunch) {
  const { color, width, alpha, dash, lines } = bunch;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash ? [5, 5] : []);
  ctx.beginPath();
  for (let i = 0; i < lines.length; i += 3) tracePath(ctx, lines[i].cmds, lines[i + 1], lines[i + 2]);
  ctx.stroke();
  if (dash) ctx.setLineDash([]);
}

/** Стрелки того же пучка. Отдельно от линий: чужая линия не должна лечь поверх. */
export function paintArrows(ctx, pal, { width, alpha, lines }) {
  const k = width * ARROW;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = pal.edge;
  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = k;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let i = 0; i < lines.length; i += 3) {
    const e = lines[i];
    const cos = Math.cos(e.ang) * k, sin = Math.sin(e.ang) * k;
    const x = e.tx + lines[i + 1], y = e.ty + lines[i + 2];
    ctx.moveTo(x, y);
    ctx.lineTo(x - 5 * cos + 4 * sin, y - 5 * sin - 4 * cos);
    ctx.lineTo(x - 5 * cos - 4 * sin, y - 5 * sin + 4 * cos);
    ctx.closePath();
  }
  ctx.fill();
  ctx.stroke();
  ctx.lineJoin = "miter";
}

/** Подпись связи: плашка посреди линии (.sw-edge-label в index.css). */
export function paintEdgeLabel(ctx, pal, text, x, y, alpha) {
  ctx.globalAlpha = alpha;
  ctx.font = pal.fonts.label;
  const w = pal.measure(ctx, text, "label") + 14;
  const h = 20.5;
  ctx.fillStyle = pal.surface;
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  box(ctx, x - w / 2 + 0.5, y - h / 2 + 0.5, w - 1, h - 1, 5.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = pal.dim;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
}
