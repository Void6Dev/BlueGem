import { StateEffect, StateField } from "@codemirror/state";
import { ViewPlugin } from "@codemirror/view";

/**
 * Где сейчас видна разметка.
 *
 * Значки (**, ##, [[ ]]) открываются только у того места, которого касается
 * курсор, — не у всей строки. И никогда — пока зажата кнопка мыши: если
 * показать их прямо под протяжкой, текст едет из-под указателя, и выделяется
 * не то, во что целились. Отпустили кнопку — разметка догоняет.
 */

export const refresh = StateEffect.define();
const setFocus = StateEffect.define();
const setHeld = StateEffect.define();

const NOTHING = [];

export const reveal = StateField.define({
  create: () => ({ focus: false, held: false, ranges: NOTHING }),
  update(value, tr) {
    let { focus, held } = value;
    for (const e of tr.effects) {
      if (e.is(setFocus)) focus = e.value;
      if (e.is(setHeld)) held = e.value;
    }
    let { ranges } = value;
    if (!held) ranges = focus ? tr.state.selection.ranges : NOTHING;
    else if (tr.docChanged) ranges = ranges.map((r) => r.map(tr.changes));
    if (focus === value.focus && held === value.held && ranges === value.ranges) return value;
    return { focus, held, ranges };
  },
});

/** Касается ли курсор (или край выделения) отрезка. */
export function touches(state, from, to) {
  return state.field(reveal).ranges.some((r) => (
    (r.head >= from && r.head <= to) || (r.anchor >= from && r.anchor <= to)
  ));
}

/** Мышь зажата: разметка замирает до отпускания. Возвращает «отпустить». */
export function hold(view, onRelease) {
  view.dispatch({ effects: setHeld.of(true) });
  const release = (e) => {
    window.removeEventListener("mouseup", release, true);
    window.removeEventListener("dragend", release, true);
    window.removeEventListener("blur", release);
    // Сначала своё дело закончит сам CodeMirror — он слушает то же отпускание.
    setTimeout(() => {
      if (!view.dom.isConnected) return;
      view.dispatch({ effects: setHeld.of(false) });
      onRelease?.(e);
    });
  };
  window.addEventListener("mouseup", release, true);
  window.addEventListener("dragend", release, true);
  window.addEventListener("blur", release);
}

/**
 * Фокус сверяем сами. Своё событие (focusChangeEffect) CodeMirror откладывает и
 * молча выбрасывает, если следом успела пройти другая правка, — а на открытии
 * блокнота их несколько подряд, и поле считалось бы неактивным навсегда.
 */
const trackFocus = ViewPlugin.define((view) => {
  const sync = () => setTimeout(() => {
    if (view.dom.isConnected && view.hasFocus !== view.state.field(reveal).focus) {
      view.dispatch({ effects: setFocus.of(view.hasFocus) });
    }
  });
  view.contentDOM.addEventListener("focus", sync);
  view.contentDOM.addEventListener("blur", sync);
  sync();
  return {
    destroy() {
      view.contentDOM.removeEventListener("focus", sync);
      view.contentDOM.removeEventListener("blur", sync);
    },
  };
});

export const revealTracking = [reveal, trackFocus];
