// Холст большого графа.
//
// React Flow держит каждую карточку и каждую связь отдельным куском DOM. Пока
// их сотня, это удобно; на тысяче карточек в кадре браузер на каждый сдвиг
// заново раскладывает по слоям двадцать пять тысяч элементов, и холст едет
// восемь кадров в секунду — сколько ни экономь в JavaScript. Поэтому на большом
// графе то, что не под рукой, рисуется одной картинкой:
//
//  · связи — все, кроме той, что под курсором, и выделенных: эти остаются
//    живыми рёбрами React Flow со всеми опорами, меню и протяжкой;
//  · карточки — когда их в кадре больше, чем браузер тянет (см. cardLod.js).
//    В DOM от них остаются прозрачные прямоугольники: клик, перенос, меню и
//    рамка выделения работают как всегда.
//
// Картинка рисуется с запасом по краям и при движении просто сдвигается, как
// любой слой браузера (layer.js). Перерисовка нужна, когда запас кончился,
// масштаб ушёл заметно или что-то изменилось на самом графе — и всегда не чаще
// раза в кадр.
//
// Пока карточки тянут, граф разложен на три слоя: неподвижное; то, что едет
// вместе; и связи между тем и другим. Первые два — готовые картинки, второй
// только сдвигается, и заново каждый кадр рисуются одни натянутые связи.
import { edgeLine, distToLine } from "@/lib/edgeGeometry";
import { FAR_ZOOM } from "./cardLod";
import { Layer } from "./layer";
import { createPalette, paintArrows, paintEdgeLabel, paintEdges, paintHead, paintPlate } from "./paint";

// Через сколько после остановки перерисовать начисто в точном масштабе.
const SETTLE_MS = 90;
// Как часто рамка выделения сообщает о себе редактору. Настоящим карточкам без
// этого не подсветиться; нарисованные подсвечиваются каждый кадр здесь же, и
// там редактор узнаёт о выделенном один раз — когда рамку отпустят.
const SELECT_MS = 120;
const SIZES_MS = 120;
// Через сколько после остановки холста вернуть карточки под мышь.
const REST_MS = 140;
// Половина ширины полосы, в которой курсор «над связью»: та же, что у ребра в
// DOM, но не уже пары пикселей экрана — иначе издали в линию не попасть. И не
// шире: со связи холст не тянут, а на густом графе они занимают все просветы.
const HIT = 9;
const HIT_PX = 2;

const NONE = { x: 0, y: 0 };

// На каком слое лежит связь или карточка, пока что-то тянут.
const STAYS = 0;
const LIFTED = 1;
const TAUT = 2;

/** Перелив связи от карточки к карточке: тот же, что у ребра в DOM. */
function fade(ctx, line, from, to) {
  const a = line.pts[0], b = line.pts[line.pts.length - 1];
  const { x, y } = line.shift;
  const g = ctx.createLinearGradient(a.x + x, a.y + y, b.x + x, b.y + y);
  g.addColorStop(0, from);
  g.addColorStop(1, to);
  return g;
}

/**
 * Место карточки — через left/top, а не через transform, которым её ставит
 * React Flow. Каждый transform заводит в браузере отдельный узел при сборке
 * слоёв, даже у пустого прямоугольника: на тысяче карточек сборка занимала
 * половину кадра при любом изменении на холсте. Отсчитывать положение от угла
 * слоя браузеру ничего не стоит.
 */
export const placeStyle = ({ x, y }) => ({ transform: "none", left: x, top: y });

export class CanvasEngine {
  constructor(store, lod) {
    this.store = store;
    this.lod = lod;
    this.base = null;         // слои: неподвижное, натянутые связи, поднятое
    this.taut = null;
    this.lifted = null;
    this.probe = null;
    this.palette = null;
    this.frame = 0;
    this.settle = 0;
    this.dirty = false;
    this.edges = [];
    this.lineCache = new Map();
    this.drawLines = false;   // связи рисуем мы
    this.flat = false;        // …одним цветом, без перелива
    this.big = false;         // карточек много
    this.moves = new Map();   // куда утащили карточки, пока их держат: id → {x, y}
    this.dragging = false;
    this.els = new Map();     // обёртки настоящих карточек из тех, что тянут
    this.liftedAt = NONE;     // при каком сдвиге нарисовано поднятое
    this.hoverEdge = null;
    this.pending = [];        // изменения узлов, придержанные до конца жеста
    this.pendingTimer = 0;
    this.touched = new Set(); // нарисованные карточки, которых задела рамка
    this.resting = null;      // слой карточек, убранный на время движения
    this.restTimer = 0;
    this.onNodesChange = null;
    this.onMoves = null;
    lod.onDrained = () => this.invalidate();
  }

  attach([base, taut, lifted], probe) {
    this.base = new Layer(base);
    this.taut = new Layer(taut, 0);
    this.lifted = new Layer(lifted);
    this.probe = probe;
    this.unsub = this.store.subscribe((s, p) => {
      if (s.transform !== p.transform) this.onTransform(s);
      if (s.nodes !== p.nodes) {
        // Граф принял новые места — свои поправки больше не нужны.
        if (this.moves.size && !this.dragging) this.land(s);
        this.invalidate();
      }
      if (p.userSelectionActive && !s.userSelectionActive) this.flush();
      if (s.width !== p.width || s.height !== p.height) this.invalidate();
    });
    this.invalidate();
  }

  detach() {
    this.unsub?.();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.settle);
    clearTimeout(this.pendingTimer);
    this.wake();
    this.frame = 0;
    this.base = null;
  }

  get active() { return this.big || this.drawLines; }

  setGraph({ edges, drawLines, flat, big }) {
    this.edges = edges;
    this.drawLines = drawLines;
    this.flat = flat;
    this.big = big;
    this.syncLive();
    this.invalidate();
  }

  /** Сменились тема, шрифт или типы узлов: краски снимем заново. */
  repaint() {
    this.palette = null;
    this.invalidate();
  }

  invalidate() {
    this.dirty = true;
    this.schedule();
  }

  schedule() {
    if (this.frame || !this.base) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.tick(); });
  }

  /* ---------------- движение ---------------- */

  onTransform(s) {
    if (!this.base) return;
    clearTimeout(this.settle);
    if (this.base.place(s.transform)) this.settle = setTimeout(() => this.invalidate(), SETTLE_MS);
    this.rest(s);
    // Проверить запас и тесноту — в ближайшем кадре, одним разом.
    this.schedule();
  }

  /**
   * Пока холст едет или карточки несут, прозрачные прямоугольники под мышь не
   * нужны: они понадобятся, когда всё встанет. А стоят недёшево — браузер на
   * каждом кадре пересчитывает место каждого. Поэтому на время движения слой
   * карточек отдыхает, а всё, что на нём было, рисует холст.
   */
  rest(s) {
    if (!this.resting) {
      if (!this.lod.light || s.userSelectionActive || s.connection.inProgress) return;
      const nodes = s.domNode?.querySelector(".react-flow__nodes");
      // Развёрнутую карточку читают, а в имя могут писать прямо сейчас.
      if (!nodes || this.lod.held || nodes.querySelector("input:focus, textarea:focus, :focus-visible")) return;
      this.resting = nodes;
      nodes.classList.add("sw-nodes-resting");
    }
    clearTimeout(this.restTimer);
    // Карточки держат — ждём, пока отпустят (land), сколько бы ни держали.
    if (!this.moves.size) this.restTimer = setTimeout(() => this.wake(), REST_MS);
  }

  wake() {
    clearTimeout(this.restTimer);
    if (this.resting && this.moves.size) this.invalidate();
    this.resting?.classList.remove("sw-nodes-resting");
    this.resting = null;
  }

  countInView(s) {
    const [tx, ty, z] = s.transform;
    const x1 = -tx / z, y1 = -ty / z, x2 = x1 + s.width / z, y2 = y1 + s.height / z;
    let n = 0;
    for (const node of s.nodeLookup.values()) {
      if (node.hidden) continue;
      const p = node.internals.positionAbsolute;
      if (p.x < x2 && p.y < y2 && p.x + node.measured.width > x1 && p.y + node.measured.height > y1) n += 1;
    }
    return n;
  }

  tick() {
    const s = this.store.getState();
    if (!this.base) return;
    if (this.liveStale) { this.liveStale = false; this.syncLive(); }
    const changed = this.lod.update(s.transform[2], this.big ? this.countInView(s) : 0);
    if (!this.lod.light) this.wake();
    if (!this.active || !s.width) {
      this.base.drop();
      this.dirty = false;
      return;
    }
    if (!this.palette) this.palette = createPalette(this.probe);
    const fresh = this.dirty || changed;
    if (fresh || !this.base.covers(s)) {
      this.dirty = false;
      clearTimeout(this.settle);
      this.touched.clear();
      this.paint(this.base, s, STAYS);
    } else if (this.touched.size) {
      this.retouch(s);
    }
    if (!this.moves.size) {
      this.taut.drop();
      this.lifted.drop();
      return;
    }
    this.carryReal(s);
    const shift = this.shiftOf(s);
    const since = shift && { x: shift.x - this.liftedAt.x, y: shift.y - this.liftedAt.y };
    if (fresh || !since || !this.lifted.covers(s, since)) {
      this.paint(this.lifted, s, LIFTED);
      this.liftedAt = shift || NONE;
    } else {
      this.lifted.place(s.transform, since);
    }
    this.paint(this.taut, s, TAUT);
  }

  /**
   * Рамка выделения задела несколько карточек — рисуем поверх готовой картинки
   * только их. Весь граф заново, со связями, — один раз, когда рамку отпустят.
   */
  retouch(s) {
    const nodes = [];
    for (const id of this.touched) {
      const node = s.nodeLookup.get(id);
      if (node) nodes.push(node);
    }
    this.touched.clear();
    this.paintCards(this.base.ctx, this.base.view, STAYS, nodes);
    this.base.ctx.globalAlpha = 1;
  }

  /* ---------------- перенос ---------------- */

  /**
   * Насколько уехало всё, что тянут. Едет оно вместе, но поручиться за это
   * может только React Flow: разойдутся сдвиги — вернём null, и поднятое
   * нарисуется заново.
   */
  shiftOf(s) {
    let out = null;
    for (const [id, p] of this.moves) {
      const from = s.nodeLookup.get(id)?.internals.positionAbsolute;
      if (!from) continue;
      const x = p.x - from.x, y = p.y - from.y;
      if (!out) out = { x, y };
      else if (Math.abs(out.x - x) > 0.01 || Math.abs(out.y - y) > 0.01) return null;
    }
    return out;
  }

  /**
   * Настоящие карточки двигаем сами, мимо React Flow: место в проекте они
   * займут, когда их отпустят. Через его хранилище каждый кадр переноса
   * обходил бы всю тысячу карточек ради одной.
   */
  carryReal(s) {
    for (const [id, p] of this.moves) {
      if (!this.lod.isReal(id)) continue;
      let el = this.els.get(id);
      if (!el?.isConnected) {
        el = s.domNode?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
        if (!el) continue;
        this.els.set(id, el);
      }
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    }
  }

  /**
   * Карточки отпустили, и граф это принял. Места настоящих сверяем с ним сами:
   * React о наших сдвигах не знает и вернувшуюся на прежнее место карточку
   * счёл бы непотревоженной.
   */
  land(s) {
    for (const [id, el] of this.els) {
      const p = s.nodeLookup.get(id)?.internals.positionAbsolute;
      if (!p) continue;
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    }
    this.els.clear();
    this.moves.clear();
    this.liveStale = true;
    this.wake();
    s.domNode?.classList.remove("sw-carrying");
  }

  /* ---------------- рисование ---------------- */

  /**
   * Линия связи и её сдвиг. Когда обе карточки тянут вместе, путь между ними
   * не меняется — сдвигаем готовый, а не строим заново: при переносе тысячи
   * карточек это полторы тысячи построений в кадр.
   */
  line(e, lookup) {
    const a = lookup.get(e.source);
    const b = lookup.get(e.target);
    if (!a || !b) return null;
    let p = a.internals.positionAbsolute;
    let q = b.internals.positionAbsolute;
    const ma = this.moves.get(e.source);
    const mb = this.moves.get(e.target);
    let shift = NONE;
    if (ma || mb) {
      if (this.kindOf(e) === LIFTED) shift = { x: ma.x - p.x, y: ma.y - p.y };
      else { p = ma || p; q = mb || q; }
    }
    const { width: aw = 0, height: ah = 0 } = a.measured;
    const { width: bw = 0, height: bh = 0 } = b.measured;
    const points = e.data?.points;
    const shape = e.data?.shape;
    // Сверяем числа по одному, а не ключом-строкой: проверка идёт по каждой
    // связи на каждую перерисовку, и собирать ради неё строки дороже самой линии.
    const k = this.lineCache.get(e.id);
    if (k && k.ax === p.x && k.ay === p.y && k.bx === q.x && k.by === q.y
      && k.aw === aw && k.ah === ah && k.bw === bw && k.bh === bh && k.points === points
      && k.shape === shape && k.from === e.sourceHandle && k.to === e.targetHandle) {
      k.shift = shift;
      return k;
    }
    const made = edgeLine(
      { x: p.x, y: p.y, w: aw, h: ah }, { x: q.x, y: q.y, w: bw, h: bh },
      { sourceHandle: e.sourceHandle, targetHandle: e.targetHandle, points, shape }
    );
    Object.assign(made, {
      ax: p.x, ay: p.y, aw, ah, bx: q.x, by: q.y, bw, bh,
      points, shape, from: e.sourceHandle, to: e.targetHandle, shift,
    });
    this.lineCache.set(e.id, made);
    return made;
  }

  /** На каком слое связь, пока что-то тянут. */
  kindOf(e) {
    const a = this.moves.has(e.source), b = this.moves.has(e.target);
    if (!a && !b) return STAYS;
    // Опоры лежат на холсте и с карточками не едут: такая связь гнётся на ходу.
    return a && b && !e.data?.points?.length ? LIFTED : TAUT;
  }

  paint(layer, s, kind) {
    const view = layer.begin(s);
    const { ctx } = layer;
    if (this.drawLines) this.paintLines(ctx, s, view, kind);
    if (this.big && kind !== TAUT) this.paintCards(ctx, view, kind, s.nodeLookup.values());
    layer.place(s.transform);
  }

  paintLines(ctx, s, view, kind) {
    const pal = this.palette;
    const far = view.z < FAR_ZOOM;
    const lookup = s.nodeLookup;
    // Выделено рамкой — подсвечиваем и связи между выделенным: так же поступает
    // React Flow с рёбрами в DOM.
    const picked = this.pickedMany(lookup);
    const bunches = new Map();
    const labels = [];
    for (const e of this.edges) {
      if (e.hidden || (this.moves.size && this.kindOf(e) !== kind)) continue;
      const line = this.line(e, lookup);
      if (!line) continue;
      const { x: dx, y: dy } = line.shift;
      if (line.x1 + dx > view.x2 || line.x2 + dx < view.x1
        || line.y1 + dy > view.y2 || line.y2 + dy < view.y1) continue;
      const bright = e.selected || (picked && (picked.has(e.source) || picked.has(e.target)));
      const faded = !bright && e.className?.includes("sw-edge-faded");
      const from = lookup.get(e.source).data.nodeType?.color;
      const to = lookup.get(e.target).data.nodeType?.color;
      const own = e.data?.color || from;
      const color = own ? pal.ink(own) : pal.edge;
      const width = far ? 5 : bright ? 3 : 2;
      const alpha = (far && !bright ? 0.45 : 1) * (faded ? 0.28 : 1);
      if (e.label && !far) labels.push(e.label, line.mid.x + dx, line.mid.y + dy, faded ? 0.28 : 1);
      // Перелив из цвета в цвет — у каждой связи свой, в пучок её не собрать.
      if (!this.flat && !e.data?.color && from && to && from !== to) {
        const paint = fade(ctx, line, color, pal.ink(to));
        bunches.set(e.id, { color: paint, width, alpha, dash: !!e.animated, lines: [line, dx, dy] });
        continue;
      }
      // Пока связей немного, порядок наложения сохраняем как в списке.
      const key = this.flat ? `${color}|${width}|${alpha}|${!!e.animated}` : e.id;
      let bunch = bunches.get(key);
      if (!bunch) { bunch = { color, width, alpha, dash: !!e.animated, lines: [] }; bunches.set(key, bunch); }
      bunch.lines.push(line, dx, dy);
    }
    // Бледные вниз: яркая связь не должна прятаться под пучком фоновых.
    const order = [...bunches.values()].sort((p, q) => p.alpha - q.alpha);
    for (const b of order) paintEdges(ctx, b);
    for (const b of order) paintArrows(ctx, pal, b);
    for (let i = 0; i < labels.length; i += 4) {
      paintEdgeLabel(ctx, pal, labels[i], labels[i + 1], labels[i + 2], labels[i + 3]);
    }
  }

  pickedMany(lookup) {
    const out = new Set();
    for (const n of lookup.values()) if (n.selected) out.add(n.id);
    return out.size > 1 ? out : null;
  }

  paintCards(ctx, view, kind, nodes) {
    const pal = this.palette;
    const { scale } = view;
    const far = view.z < FAR_ZOOM;
    const { light } = this.lod;
    const top = [];
    const draw = (node) => {
      const d = node.data;
      const p = this.moves.get(node.id) || node.internals.positionAbsolute;
      const n = {
        x: p.x, y: p.y, w: node.measured.width, h: node.measured.height,
        color: d.nodeType?.color || "#64748b",
        icon: d.nodeType?.icon || "",
        type: d.nodeType?.label ? d.nodeType.label.toUpperCase() : "",
        title: d.title || this.untitled,
        untitled: !d.title,
        detailed: d.expanded || d.cardMode !== "compact",
        degree: d.degree, crossLinks: d.crossLinks,
        selected: node.selected, linking: d.linking, linkable: d.linkable, hit: d.hit,
        alpha: d.dimmed ? 0.16 : d.faded ? 0.38 : 1,
      };
      ctx.globalAlpha = n.alpha;
      if (far) paintPlate(ctx, pal, n, scale); else paintHead(ctx, pal, n, scale);
    };
    for (const node of nodes) {
      if (node.hidden) continue;
      const moved = this.moves.get(node.id);
      if (!!moved !== (kind === LIFTED)) continue;
      const p = moved || node.internals.positionAbsolute;
      if (p.x > view.x2 || p.y > view.y2
        || p.x + node.measured.width < view.x1 || p.y + node.measured.height < view.y1) continue;
      // Рисунок лежит и под настоящей карточкой: она непрозрачна и закрывает
      // его целиком, зато в кадре, где её убрали или ещё не собрали, на её
      // месте не остаётся дыры. Не подкладываем там, где рисунок было бы
      // видно: под полупрозрачной и под той, что едет за курсором.
      if (this.lod.isReal(node.id) && !this.resting && (moved
        || (!light && (node.data.dimmed || node.data.faded)))) continue;
      if (node.selected) top.push(node); else draw(node);
    }
    for (const node of top) draw(node);
  }

  /* ---------------- связи под курсором ---------------- */

  /** Какая связь под точкой экрана. */
  edgeAt(clientX, clientY) {
    if (!this.drawLines) return null;
    const s = this.store.getState();
    const box = s.domNode?.getBoundingClientRect();
    if (!box) return null;
    const [tx, ty, z] = s.transform;
    const p = { x: (clientX - box.left - tx) / z, y: (clientY - box.top - ty) / z };
    const reach = Math.max(HIT, HIT_PX / z);
    let best = reach;
    let found = null;
    for (const e of this.edges) {
      const line = !e.hidden && this.lineCache.get(e.id);
      if (!line || p.x < line.x1 - reach || p.x > line.x2 + reach
        || p.y < line.y1 - reach || p.y > line.y2 + reach) continue;
      const d = distToLine(p, line.pts);
      if (d < best) { best = d; found = e; }
    }
    return found;
  }

  setHoverEdge(id) {
    if (this.hoverEdge === id) return;
    this.hoverEdge = id;
    this.syncLive();
  }

  /**
   * Живые рёбра. React Flow знает только о них: о связи под курсором, о
   * выделенных и о только что проведённой — она ещё доигрывает своё появление.
   */
  syncLive() {
    if (!this.drawLines) { this.live = null; return; }
    const next = this.edges.filter((e) => !e.hidden
      && (e.id === this.hoverEdge || e.selected || e.className?.includes("sw-edge-new"))
      // Пока карточку тянут, её линии двигает холст: React Flow о переносе
      // узнает только в конце.
      && !(this.moves.size && (this.moves.has(e.source) || this.moves.has(e.target))));
    const s = this.store.getState();
    const now = s.edges;
    if (now.length === next.length && next.every((e, i) => e === now[i])) return;
    s.setEdges(next);
  }

  /* ---------------- изменения узлов ---------------- */

  /**
   * Изменения от React Flow на пути к редактору. Возвращает то, что отдать
   * сразу; остальное большой граф придерживает.
   *
   * Перенос, рамка выделения и замеры приходят каждый кадр, а каждое такое
   * изменение в состоянии редактора — это новый список узлов, обход проекта и
   * сотни перерисовок. Глазу же нужна только картинка, а её рисуем мы.
   */
  absorb(changes) {
    if (!this.big) return changes;
    const now = [];
    let moved = false;
    let ended = false;
    const s = this.store.getState();
    for (const c of changes) {
      if (c.type === "position" && c.dragging && c.position) {
        this.moves.set(c.id, c.position);
        moved = true;
      } else if (c.type === "select" && s.userSelectionActive) {
        this.hold(c, this.lod.light ? 0 : SELECT_MS);
        if (this.lod.light) this.touched.add(c.id);
      } else if (c.type === "dimensions" && !c.resizing) {
        this.hold(c, SIZES_MS);
        this.dirty = true;
      } else {
        if (c.type === "position") ended = true;
        now.push(c);
      }
    }
    if (moved && !this.dragging) {
      // Подняли: неподвижный слой рисуем заново, уже без того, что поехало.
      this.dragging = true;
      this.liveStale = true;
      this.rest(s);
      s.domNode?.classList.add("sw-carrying");
      this.invalidate();
    }
    if (ended) this.dragging = false;
    if (moved || ended) { this.schedule(); this.onMoves?.(); }
    // Придержанное — раньше нового: порядок изменений должен остаться прежним.
    if (now.length && this.pending.length) {
      const all = this.pending.concat(now);
      this.pending = [];
      return all;
    }
    return now;
  }

  /** Придержать изменение. Без срока — до конца жеста. */
  hold(change, ms) {
    this.pending.push(change);
    if (ms && !this.pendingTimer) this.pendingTimer = setTimeout(() => this.flush(), ms);
    this.schedule();
  }

  /** Отдать придержанное: рамку отпустили или вышло время. */
  flush() {
    clearTimeout(this.pendingTimer);
    this.pendingTimer = 0;
    if (!this.pending.length) return;
    const list = this.pending;
    this.pending = [];
    this.onNodesChange?.(list);
  }
}
