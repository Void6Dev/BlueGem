// Слой, на котором рисуется большой граф: элемент <canvas> под карточками
// React Flow и невидимый образец, с которого снимаются цвета и шрифты.
// Сама работа — в engine.js; здесь только жизнь этого слоя внутри React.
import { useEffect, useLayoutEffect, useRef } from "react";
import { useStoreApi } from "@xyflow/react";
import { NodeIcon } from "@/components/NodeIcon";
import { forgetWidths } from "@/lib/cardSize";
import { CanvasEngine } from "./engine";

// Сколько курсор должен простоять на карточке, чтобы она ожила. При быстром
// проведении по холсту он пересекает карточки десятками, и собирать каждую ради
// одного кадра незачем.
const REST_MS = 45;

export default function CanvasLayer({ engineRef, lod, edges, drawLines, flat, big, skin, icons, untitled, hostRef, onNodesChange }) {
  const store = useStoreApi();
  const layersRef = useRef(null);
  const probeRef = useRef(null);
  if (!engineRef.current) engineRef.current = new CanvasEngine(store, lod);
  const engine = engineRef.current;
  engine.onNodesChange = onNodesChange;
  engine.untitled = untitled;

  useLayoutEffect(() => {
    engine.attach([...layersRef.current.children], probeRef.current);
    return () => engine.detach();
  }, [engine]);

  // После эффектов React Flow, а не раньше: он на переключении сам
  // присваивает хранилищу пустой список связей.
  useEffect(() => { engine.setGraph({ edges, drawLines, flat, big }); }, [engine, edges, drawLines, flat, big]);
  useEffect(() => { engine.repaint(); }, [engine, skin, icons, untitled]);
  // Шрифты доезжают позже первого кадра, а холст, в отличие от вёрстки, сам
  // себя не перерисует.
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts?.addEventListener) return undefined;
    const again = () => { forgetWidths(); engine.repaint(); };
    fonts.addEventListener("loadingdone", again);
    return () => fonts.removeEventListener("loadingdone", again);
  }, [engine]);

  // Что под курсором: связь на холсте становится живым ребром, карточка-рисунок
  // — настоящей карточкой. Дальше с ними работает React Flow, как обычно.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || (!big && !drawLines)) return undefined;
    let frame = 0;
    let rest = 0;
    let at = null;
    const look = () => {
      frame = 0;
      if (!at) return;
      const { target, x, y, buttons } = at;
      // Нажата кнопка — идёт жест, под ним ничего менять нельзя. Кроме одного:
      // протянутой связи нужны точки на карточке, к которой её ведут.
      const linking = store.getState().connection.inProgress;
      if (buttons && !linking) return;
      const card = target.closest?.(".react-flow__node");
      const id = card?.getAttribute("data-id") || null;
      clearTimeout(rest);
      if (id && id !== lod.hot) {
        if (linking) lod.setHot(id);
        else rest = setTimeout(() => { if (!at?.buttons) lod.setHot(id); }, REST_MS);
      } else if (!id && lod.hot && !linking) {
        // Правят имя прямо на карточке — не отбираем её, пока не закончат.
        const el = host.querySelector(`.react-flow__node[data-id="${lod.hot}"]`);
        if (!el?.contains(document.activeElement) || el === document.activeElement) lod.setHot(null);
      }
      if (linking) return;
      const onPane = target.classList?.contains("react-flow__pane");
      const onEdge = target.closest?.(".react-flow__edge");
      if (onPane || onEdge) engine.setHoverEdge(engine.edgeAt(x, y)?.id || null);
      else if (id) engine.setHoverEdge(null);
    };
    const move = (e) => {
      at = { target: e.target, x: e.clientX, y: e.clientY, buttons: e.buttons };
      if (!frame) frame = requestAnimationFrame(look);
    };
    const leave = () => { at = null; clearTimeout(rest); };
    // С клавиатуры на карточку приходят фокусом, а не курсором.
    const focus = (e) => {
      const card = e.target.classList?.contains("react-flow__node") ? e.target : null;
      if (card?.matches(":focus-visible")) lod.setHot(card.getAttribute("data-id"));
    };
    host.addEventListener("focusin", focus);
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerleave", leave);
    return () => {
      host.removeEventListener("focusin", focus);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(rest);
    };
  }, [engine, lod, store, hostRef, big, drawLines]);

  return (
    <>
      <div ref={layersRef} className="sw-graph-layers" aria-hidden="true">
        <canvas className="sw-graph-canvas" width={0} height={0} data-testid="graph-canvas" />
        <canvas className="sw-graph-canvas" width={0} height={0} />
        <canvas className="sw-graph-canvas" width={0} height={0} />
      </div>
      <div ref={probeRef} className="sw-node sw-graph-probe" aria-hidden="true">
        <span data-probe="ink" />
        <span data-probe="plate" className="sw-node-card is-far" />
        <span data-probe="plate-title" className="sw-node-plate-title" />
        <span className="sw-node-card is-detailed"><span data-probe="title-detailed" className="sw-node-title" /></span>
        <span data-probe="title" className="sw-node-title" />
        <span data-probe="type" className="sw-node-type" />
        <span data-probe="badge" className="sw-badge" />
        <span data-probe="label" className="sw-edge-label" />
        {["", ...icons].map((name) => <span key={name} data-glyph={name}><NodeIcon name={name} /></span>)}
      </div>
    </>
  );
}
