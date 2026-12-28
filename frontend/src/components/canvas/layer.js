// Одна картинка большого графа: элемент <canvas>, нарисованный с запасом по
// краям. При движении холста её просто сдвигают, как любой слой браузера.

// Запас картинки за краем экрана, в пикселях экрана.
const MARGIN = 200;
// Насколько можно растянуть готовую картинку, прежде чем это станет заметно.
const SCALE_MIN = 0.8;
const SCALE_MAX = 1.3;

// Выше двойной плотности глаз разницы уже не ловит, а точек вчетверо больше.
// На очень больших экранах и двойная — это сотня мегабайт на слой, поэтому у
// площади тоже есть потолок.
const MAX_PIXELS = 20e6;
const density = (w, h) => Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (w * h)));

const STILL = { x: 0, y: 0 };

export class Layer {
  /** margin 0 — для слоя, который всё равно рисуется каждый кадр. */
  constructor(canvas, margin = MARGIN) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.margin = margin;
    this.drawn = null;        // вид, под который нарисована картинка
    this.view = null;         // и какую часть холста она захватила
  }

  /**
   * Чистый лист под нынешний вид. Возвращает, какая часть холста на нём
   * помещается, — в координатах холста.
   */
  begin({ transform: [tx, ty, z], width, height }) {
    const { canvas, ctx, margin: m } = this;
    const dpr = density(width + m * 2, height + m * 2);
    const w = Math.ceil((width + m * 2) * dpr);
    const h = Math.ceil((height + m * 2) * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${w / dpr}px`;
      canvas.style.height = `${h / dpr}px`;
    } else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(z * dpr, 0, 0, z * dpr, (tx + m) * dpr, (ty + m) * dpr);
    this.drawn = { x: tx, y: ty, z, dpr, w: width, h: height };
    this.view = {
      z, scale: z * dpr,
      x1: (-tx - m) / z, y1: (-ty - m) / z, x2: (width - tx + m) / z, y2: (height - ty + m) / z,
    };
    return this.view;
  }

  /** Где встанет картинка под видом s, если нарисованное уехало на shift. */
  at([tx, ty, z], shift) {
    const v = this.drawn;
    const k = z / v.z;
    return {
      k,
      x: tx + shift.x * z - (this.margin + v.x) * k,
      y: ty + shift.y * z - (this.margin + v.y) * k,
    };
  }

  /** Подвинуть готовую картинку. true — она растянута, и её стоит обновить. */
  place(transform, shift = STILL) {
    const v = this.drawn;
    if (!v) return false;
    let { x, y } = this.at(transform, shift);
    const { k } = this.at(transform, shift);
    // Без масштаба встаём ровно в пиксели — иначе картинка на ходу мылится.
    if (k === 1) { x = Math.round(x * v.dpr) / v.dpr; y = Math.round(y * v.dpr) / v.dpr; }
    this.canvas.style.transform = `translate(${x}px,${y}px) scale(${k})`;
    return k !== 1;
  }

  /** Хватает ли нарисованного на то, что сейчас в кадре. */
  covers({ transform, width, height }, shift = STILL) {
    const v = this.drawn;
    const m = this.margin * 2;
    if (!v || v.w !== width || v.h !== height || v.dpr !== density(width + m, height + m)) return false;
    const { x, y, k } = this.at(transform, shift);
    if (k < SCALE_MIN || k > SCALE_MAX) return false;
    return x <= 0 && y <= 0 && x + (width + m) * k >= width && y + (height + m) * k >= height;
  }

  /** Слой больше не нужен: память под картинку отдаём сразу. */
  drop() {
    if (!this.drawn) return;
    this.drawn = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.canvas.style.width = "0";
    this.canvas.style.height = "0";
  }
}
