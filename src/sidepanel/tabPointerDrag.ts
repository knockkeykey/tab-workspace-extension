const DRAG_THRESHOLD = 5;
const DETACH_DISTANCE = 12;
const SCROLL_EDGE = 30;

export function tabWindowBounds({ screenX, screenY }: { screenX: number; screenY: number }) {
  const left = Math.round(screenX) - 90;
  const top = Math.round(screenY) - 18;
  const { availLeft, availTop, availWidth, availHeight } =
    window.screen as Screen & { availLeft?: number; availTop?: number };
  if (availLeft === undefined || availTop === undefined) return { left, top };
  const right = availLeft + availWidth;
  const bottom = availTop + availHeight;
  // For drops on another display, let Chrome resolve the placement.
  if (screenX < availLeft || screenX >= right || screenY < availTop || screenY >= bottom) return { left, top };
  const width = Math.min(window.outerWidth, availWidth);
  const height = Math.min(window.outerHeight, availHeight);
  if (width <= 0 || height <= 0) return { left, top };
  return {
    left: Math.max(availLeft, Math.min(left, right - width)),
    top: Math.max(availTop, Math.min(top, bottom - height)),
    width,
    height,
  };
}

export function beginTabPointerDrag(
  initial: PointerEvent,
  row: HTMLElement,
  captureTarget: HTMLElement,
  scrollRegion: HTMLElement | null,
  onStart: () => void,
  onFinish: (point?: { screenX: number; screenY: number }) => void,
): () => void {
  const { pointerId } = initial;
  let transfer: DataTransfer | null = null;
  let target: Element | null = null;
  let position = initial;
  let frame = 0;

  function dispatch(
    element: Element, type: string, event: PointerEvent, relatedTarget?: Element | null,
  ): boolean {
    const { clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey } = event;
    return element.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer: transfer, relatedTarget,
      clientX, clientY, screenX, screenY, altKey, ctrlKey, metaKey, shiftKey,
    }));
  }

  function hitTest(event: PointerEvent): Element | null {
    const next = document.elementFromPoint(event.clientX, event.clientY);
    if (target && target !== next) dispatch(target, 'dragleave', event, next);
    target = next;
    return target;
  }

  function updateTarget() {
    frame = 0;
    const hovered = hitTest(position);
    if (!hovered) return;
    dispatch(hovered, 'dragover', position);

    if (!scrollRegion?.contains(hovered)) return;
    const { top, bottom } = scrollRegion.getBoundingClientRect();
    const edge = Math.min(SCROLL_EDGE, (bottom - top) / 2);
    if (edge <= 0) return;
    const speed = Math.max(0, edge - (bottom - position.clientY)) -
      Math.max(0, edge - (position.clientY - top));
    if (speed === 0) return;
    const before = scrollRegion.scrollTop;
    scrollRegion.scrollTop += Math.sign(speed) * Math.max(1, Math.round(Math.abs(speed) / 2));
    if (scrollRegion.scrollTop !== before) frame = requestAnimationFrame(updateTarget);
  }

  function finish(event?: PointerEvent) {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('pointercancel', cancelPointer, true);
    window.removeEventListener('keydown', keyDown, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('dragstart', preventNativeDrag, true);
    captureTarget.removeEventListener('lostpointercapture', cancelPointer);
    cancelAnimationFrame(frame);
    if (captureTarget.hasPointerCapture(pointerId)) captureTarget.releasePointerCapture(pointerId);

    let point: { screenX: number; screenY: number } | undefined;
    if (transfer) {
      if (event) {
        const dropTarget = hitTest(event);
        if (dropTarget && !dispatch(dropTarget, 'dragover', event)) {
          dispatch(dropTarget, 'drop', event);
        } else {
          const { clientX, clientY, screenX, screenY } = event;
          if (clientX < -DETACH_DISTANCE || clientY < -DETACH_DISTANCE ||
              clientX > window.innerWidth + DETACH_DISTANCE || clientY > window.innerHeight + DETACH_DISTANCE) {
            point = { screenX, screenY };
          }
        }
      }
      if (target) dispatch(target, 'dragleave', event ?? position, null);
      dispatch(row, 'dragend', event ?? position);
      transfer = null;
    }
    onFinish(point);
  }

  function move(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    if ((event.buttons & 1) === 0) {
      cancel();
      return;
    }
    position = event;
    if (!transfer) {
      if (Math.hypot(event.clientX - initial.clientX, event.clientY - initial.clientY) < DRAG_THRESHOLD) return;
      if (!row.isConnected || row.getAttribute('draggable') !== 'true') {
        cancel();
        return;
      }
      captureTarget.setPointerCapture(pointerId);
      transfer = new DataTransfer();
      dispatch(row, 'dragstart', event);
      onStart();
    }
    if (!frame) frame = requestAnimationFrame(updateTarget);
  }

  function release(event: PointerEvent) {
    if (event.pointerId === pointerId) finish(event);
  }

  function cancelPointer(event: PointerEvent) {
    if (event.pointerId === pointerId) cancel();
  }

  function keyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') cancel();
  }

  function cancel() {
    finish();
  }

  // HTML dragend reports the same drop effect for Escape and a release offsite.
  // Capture the pointer so only a real mouse release can create a window.
  function preventNativeDrag(event: DragEvent) {
    if (event.isTrusted && row.contains(event.target as Node)) event.preventDefault();
  }

  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', cancelPointer, true);
  window.addEventListener('keydown', keyDown, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('dragstart', preventNativeDrag, true);
  captureTarget.addEventListener('lostpointercapture', cancelPointer);
  return cancel;
}
