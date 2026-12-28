// Мини-карта большого графа.
//
// Штатная держит по прямоугольнику SVG на узел, и каждый — со своей подпиской
// на холст. Хуже другое: стоит кадру выйти за край графа, как у карты меняется
// охват, и браузер заново раскладывает все прямоугольники — тысячу на каждый
// кадр движения. Это стоило дороже самого холста. Здесь та же карта одним
// рисунком: тысяча закрашенных прямоугольников размером с точку — доли
// миллисекунды.
//
// Размеры, поля и жесты повторяют MiniMap из React Flow: карту тянут — едет
// холст, над картой крутят колесо — меняется масштаб.
import { useEffect, useRef } from "react";
import { Panel, useReactFlow, useStoreApi } from "@xyflow/react";
import { toRgba } from "./paint";

const PAD = 5;

export default function MiniCanvas({ engineRef, style, nodeColor, maskColor, skin }) {
  const store = useStoreApi();
  const rf = useReactFlow();
  const canvasRef = useRef(null);
  const scaleRef = useRef(1);
  const { width: W, height: H } = style;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    let frame = 0;
    let mask = null;

    const draw = () => {
      frame = 0;
      const s = store.getState();
      const [tx, ty, z] = s.transform;
      if (!s.width) return;
      if (!mask) { canvas.style.color = maskColor; mask = toRgba(getComputedStyle(canvas).color); }
      const view = { x: -tx / z, y: -ty / z, w: s.width / z, h: s.height / z };
      let x1 = view.x, y1 = view.y, x2 = view.x + view.w, y2 = view.y + view.h;
      const moves = engineRef.current?.moves;
      const byColor = new Map();
      for (const n of s.nodeLookup.values()) {
        if (n.hidden) continue;
        const p = moves?.get(n.id) || n.internals.positionAbsolute;
        const w = n.measured.width || 0, h = n.measured.height || 0;
        if (p.x < x1) x1 = p.x;
        if (p.y < y1) y1 = p.y;
        if (p.x + w > x2) x2 = p.x + w;
        if (p.y + h > y2) y2 = p.y + h;
        const c = nodeColor(n);
        let list = byColor.get(c);
        if (!list) { list = []; byColor.set(c, list); }
        list.push(p.x, p.y, w, h);
      }
      const k = Math.max((x2 - x1) / W, (y2 - y1) / H) || 1;
      scaleRef.current = k;
      const full = k * (1 + (2 * PAD) / Math.max(W, H));
      const ox = (x1 + x2) / 2 - (W * full) / 2, oy = (y1 + y2) / 2 - (H * full) / 2;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const m = dpr / full;
      ctx.setTransform(m, 0, 0, m, -ox * m, -oy * m);
      for (const [color, r] of byColor) {
        ctx.fillStyle = color;
        for (let i = 0; i < r.length; i += 4) ctx.fillRect(r[i], r[i + 1], r[i + 2], r[i + 3]);
      }
      ctx.fillStyle = mask;
      ctx.beginPath();
      ctx.rect(ox, oy, W * full, H * full);
      ctx.rect(view.x, view.y, view.w, view.h);
      ctx.fill("evenodd");
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(draw); };
    ask();
    const stop = store.subscribe((s, p) => {
      if (s.transform !== p.transform || s.nodes !== p.nodes || s.width !== p.width || s.height !== p.height
        || engineRef.current?.moves.size) ask();
    });
    const engine = engineRef.current;
    if (engine) engine.onMoves = ask;
    return () => {
      stop();
      if (engine) engine.onMoves = null;
      if (frame) cancelAnimationFrame(frame);
    };
    // skin — настройки проекта: со сменой темы меняется и цвет маски.
  }, [store, engineRef, W, H, nodeColor, maskColor, skin]);

  useEffect(() => {
    const canvas = canvasRef.current;
    let from = null;
    const down = (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      from = { x: e.clientX, y: e.clientY };
    };
    const move = (e) => {
      if (!from) return;
      const { x, y, zoom } = rf.getViewport();
      const k = scaleRef.current * zoom;
      rf.setViewport({ x: x - (e.clientX - from.x) * k, y: y - (e.clientY - from.y) * k, zoom });
      from = { x: e.clientX, y: e.clientY };
    };
    const up = () => { from = null; };
    const wheel = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const step = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002);
      rf.zoomTo(rf.getZoom() * 2 ** step);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
    };
  }, [rf]);

  return (
    <Panel position="bottom-right" className="react-flow__minimap" style={style} data-testid="rf__minimap">
      <canvas ref={canvasRef} className="sw-mini-canvas" style={{ width: W, height: H }} />
    </Panel>
  );
}
