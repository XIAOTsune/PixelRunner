// 100% fits the entire capture. Only the canvas display moves, never the output coordinates.
export function bindCanvasViewport(get) {
  const viewport = get("Viewport"), canvas = get("Canvas");
  const plus = get("ZoomIn"), minus = get("ZoomOut"), reset = get("ZoomReset");
  const maxScale = 8;
  let enabled = false, scale = 1, x = 0, y = 0, drag = null;

  function position() {
    const { clientWidth: width, clientHeight: height } = viewport;
    const fit = Math.min(width / canvas.width, height / canvas.height);
    const clamp = (value, overflow) => {
      const limit = Math.max(0, overflow / 2);
      return Math.max(-limit, Math.min(value, limit));
    };
    x = clamp(x, canvas.width * fit * scale - width);
    y = clamp(y, canvas.height * fit * scale - height);
    canvas.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }

  function endDrag(event) {
    if (!drag || (event?.pointerId != null && event.pointerId !== drag.id)) return;
    if (viewport.hasPointerCapture(drag.id)) viewport.releasePointerCapture(drag.id);
    drag = null;
    viewport.classList.remove("is-dragging");
  }

  function zoom(next, anchorX = 0, anchorY = 0) {
    endDrag();
    next = Math.min(maxScale, Math.max(1, next));
    x = anchorX + (x - anchorX) * next / scale;
    y = anchorY + (y - anchorY) * next / scale;
    scale = next;
    position();
    viewport.classList.toggle("is-zoomed", scale > 1);
    reset.textContent = `${Math.round(scale * 100)}%`;
    minus.disabled = !enabled || scale === 1;
    plus.disabled = !enabled || scale === maxScale;
    reset.disabled = !enabled;
  }

  plus.onclick = () => zoom(scale * 1.25);
  minus.onclick = () => zoom(scale / 1.25);
  reset.onclick = () => zoom(1);
  viewport.ondblclick = () => { if (enabled) zoom(1); };
  viewport.addEventListener("wheel", event => {
    if (!enabled || !event.deltaY) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const delta = event.deltaMode === 0 ? event.deltaY : event.deltaY * 32;
    zoom(scale * 1.25 ** Math.max(-1, Math.min(1, -delta / 100)),
      event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
  }, { passive: false });
  viewport.onpointerdown = event => {
    if (!enabled || scale === 1 || event.button !== 0 || drag) return;
    viewport.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.classList.add("is-dragging");
  };
  viewport.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    x += event.clientX - drag.x;
    y += event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    position();
  };
  viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = endDrag;
  window.addEventListener("blur", endDrag);
  new ResizeObserver(position).observe(viewport);
  zoom(1);
  return active => {
    if (enabled === active) return;
    enabled = active;
    zoom(active ? scale : 1);
  };
}
