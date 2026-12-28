// Ступени детализации карточек — и очередь, по которой карточки меняют ступень.
//
// Порог детализации пересекают все карточки сразу, посреди движения колеса.
// Пока каждая отвечала на него сама, в один кадр попадала пересборка всех: на
// трёх сотнях карточек холст вставал на треть секунды ровно в тот момент, когда
// его двигают. useDeferredValue дробил расчёт, но не вставку в DOM — она всё
// равно приходилась одним куском.
//
// Здесь порог задаёт только цель, а карточки приходят к ней по нескольку штук
// за кадр: столько, сколько кадр выдерживает. Успели — берём больше, не
// успели — меньше.
//
// Самая нижняя ступень — LIGHT: карточки в DOM нет вовсе, только пустой
// прямоугольник под мышь, а рисует её общий холст (engine.js).
import { createContext } from "react";

export const LOD_LIGHT = -1;
export const LOD_ICON = 0;
export const LOD_HEAD = 1;
export const LOD_FULL = 2;

// Порог «карты»: ниже него карточка становится плашкой, а редактор вешает на
// холст .sw-far (см. FarZoomFlag в CanvasParts.jsx) — числа обязаны совпадать.
export const FAR_ZOOM = 0.3;
// Ниже 0.55 текст тела уже не читается — показывать его значит платить за
// разбор markdown ни за что; ниже 0.3 не читается и заголовок.
const FULL_ZOOM = 0.55;
export const lodOf = (zoom) => (zoom < FAR_ZOOM ? LOD_ICON : zoom < FULL_ZOOM ? LOD_HEAD : LOD_FULL);

// Больше стольких настоящих карточек в кадре не держим: дальше их рисует холст.
// Два числа, а не одно: иначе у границы вид мигал бы на каждом сдвиге.
const CROWD_IN = 240;
const CROWD_OUT = 170;

// Сколько карточек пересобрать за кадр. Верх — чтобы и на быстрой машине одна
// порция не съедала кадр целиком.
const BATCH_MIN = 2;
const BATCH_MAX = 24;
const SLOW_FRAME = 22;
// Убирать карточки в рисунок — другое дело: это дёшево, а тормозят холст как раз
// те, что ещё не убраны. Урезать порцию за медленный кадр значило бы держать его
// медленным.
const DROP = 150;

export function createCardLod() {
  const cards = new Map();   // id → { lod, set, pinned }
  const queue = new Set();
  let zoomLod = LOD_FULL;    // ступень по масштабу
  let light = false;         // карточки рисует холст
  let big = false;           // граф большой: новые карточки входят через очередь
  let known = false;         // …и это уже учтено в light
  let hot = null;            // карточка под курсором — всегда настоящая
  let batch = 6;
  let frame = 0;
  let prev = 0;
  let onDrained = null;
  let rush = false;          // без порций: граф собирают целиком для снимка

  const wanted = (id, card) => {
    if (!light || id === hot) return zoomLod;
    // Развёрнутую карточку разворачивали, чтобы читать.
    return card.pinned && zoomLod > LOD_ICON ? zoomLod : LOD_LIGHT;
  };

  const apply = (id, card) => {
    const lod = wanted(id, card);
    if (card.lod === lod) return false;
    card.lod = lod;
    card.set(lod);
    return true;
  };

  const pump = (now) => {
    frame = 0;
    // Прошлый кадр затянулся — значит, порция велика; меряем кадром целиком,
    // а не своим временем: вставка в DOM и отрисовка случаются после нас.
    if (prev) batch = now - prev > SLOW_FRAME ? Math.max(BATCH_MIN, batch >> 1) : Math.min(BATCH_MAX, batch + 2);
    let done = 0;
    let dropped = 0;
    for (const id of queue) {
      queue.delete(id);
      const card = cards.get(id);
      if (card && apply(id, card)) { if (card.lod === LOD_LIGHT) dropped += 1; else done += 1; }
      if ((done >= batch || dropped >= DROP) && !rush) break;
    }
    if (queue.size) { prev = now; frame = requestAnimationFrame(pump); } else { prev = 0; onDrained?.(); }
  };

  const plan = (id) => {
    queue.add(id);
    if (!frame) frame = requestAnimationFrame(pump);
  };

  const replan = () => {
    for (const [id, card] of cards) if (wanted(id, card) !== card.lod) plan(id);
  };

  return {
    /**
     * Граф большой — говорит редактор и до появления карточек: иначе вся тысяча
     * успеет родиться настоящей и будет потом разбираться по одной.
     */
    expect(isBig) { big = isBig; },
    /** С какой ступени карточка начинает жизнь. */
    initial(id) {
      // На небольшом графе карточка сразу такая, какой должна быть. На большом
      // входит пустой, а место её занимает рисунок на холсте: при движении
      // в кадр въезжает целый ряд, и собрать его разом — потерять кадр.
      return big || light ? LOD_LIGHT : zoomLod;
    },
    mount(id, lod, set, pinned) {
      const card = { lod, set, pinned };
      cards.set(id, card);
      if (wanted(id, card) !== lod) plan(id);
      return () => {
        if (cards.get(id) !== card) return;
        cards.delete(id);
        queue.delete(id);
        if (hot === id) hot = null;
      };
    },
    pin(id, pinned) {
      const card = cards.get(id);
      if (!card || card.pinned === pinned) return;
      card.pinned = pinned;
      if (wanted(id, card) !== card.lod) plan(id);
    },
    /**
     * Карточка под курсором. Становится настоящей вне очереди: у неё живые
     * точки связи, края и текст, как и вблизи. Прежняя возвращается в рисунок.
     */
    setHot(id) {
      if (hot === id) return;
      const was = hot;
      hot = id;
      for (const x of [was, id]) {
        const card = x && cards.get(x);
        if (card) apply(x, card);
      }
    },
    get hot() { return hot; },
    get light() { return light; },
    /** Есть ли среди рисунков карточка, которую держат настоящей. */
    get held() {
      for (const [id, card] of cards) if (card.pinned && id !== hot && card.lod !== LOD_LIGHT) return true;
      return false;
    },
    /** Настоящая ли карточка сейчас стоит в DOM. */
    isReal(id) {
      const card = cards.get(id);
      return !!card && card.lod !== LOD_LIGHT;
    },
    /** Масштаб и теснота в кадре → к какой ступени идут карточки. */
    update(zoom, inView) {
      const lod = lodOf(zoom);
      const nextLight = big && (lod === LOD_ICON || inView > (light ? CROWD_OUT : CROWD_IN));
      if (lod === zoomLod && nextLight === light && known === big) return false;
      zoomLod = lod;
      light = nextLight;
      known = big;
      replan();
      return true;
    },
    set onDrained(fn) { onDrained = fn; },
    set rush(on) { rush = on; },
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      queue.clear();
    },
  };
}

export const CardLodContext = createContext(null);
