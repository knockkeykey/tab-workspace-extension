import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export const MOTION_EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const MOTION_EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';
export const MOTION_EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
export const MOTION_EASE_STANDARD = 'cubic-bezier(0.2, 0, 0, 1)';
export const MOTION_EASE_DISMISS = MOTION_EASE_OUT;

const arrivalFlashTimers = new WeakMap<HTMLElement, number>();

/**
 * Plays a single subtle arrival highlight on an element (e.g. after move or restore)
 * and guarantees class cleanup even when the animation runs on ::after or a hidden tab.
 */
export function triggerArrivalFlash(el: HTMLElement, durationMs = 620): void {
  const prevTimer = arrivalFlashTimers.get(el);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }
  el.classList.remove('causal-arrival-flash');
  void el.offsetWidth;
  el.classList.add('causal-arrival-flash');
  const clear = () => {
    const t = arrivalFlashTimers.get(el);
    if (t !== undefined) {
      window.clearTimeout(t);
      arrivalFlashTimers.delete(el);
    }
    el.classList.remove('causal-arrival-flash');
  };
  el.addEventListener('animationend', clear, { once: true });
  arrivalFlashTimers.set(el, window.setTimeout(clear, durationMs));
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

export type PresenceState = 'entering' | 'open' | 'exiting' | 'closed';

/**
 * Keeps an overlay / surface mounted briefly while its exit animation plays,
 * immediately disabling pointer events on exit so clicks are never blocked.
 */
export function usePresence(
  open: boolean,
  exitDurationMs = 130
): { mounted: boolean; state: PresenceState } {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<PresenceState>(open ? 'open' : 'closed');

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (prefersReducedMotion()) {
        setState('open');
        return;
      }
      setState('entering');
      const raf = requestAnimationFrame(() => setState('open'));
      return () => cancelAnimationFrame(raf);
    }

    if (!mounted) {
      setState('closed');
      return;
    }

    if (prefersReducedMotion() || exitDurationMs <= 0) {
      setState('closed');
      setMounted(false);
      return;
    }

    setState('exiting');
    const timer = window.setTimeout(() => {
      setState('closed');
      setMounted(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [open, exitDurationMs, mounted]);

  return { mounted, state };
}

interface FlipSnapshot {
  el: HTMLElement;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: string;
  animation?: Animation;
  dx?: number;
  dy?: number;
}

export interface FlipListOptions {
  /** Set false to suppress motion (e.g. while searching or switching window scope). */
  enabled?: boolean;
  /** Skip per-item FLIP when too many items move at once. */
  maxAnimatedItems?: number;
  duration?: number;
  easing?: string;
  itemSelector?: string;
  keyAttr?: string;
  /** Animate removed items out as inert ghosts before surviving items close the gap. */
  exitAnimation?: boolean;
  /** Animate newly inserted or restored items in with a subtle arrival highlight. */
  enterAnimation?: boolean;
  /** Refresh the baseline after a responsive container width change. */
  resetOnResize?: boolean;
}

/**
 * Lightweight WAAPI FLIP hook for vertical/grid lists (workspace cards, todos, archives).
 * Automatically skips initial mount and respects prefers-reduced-motion.
 */
export function useFlipList(
  containerRef: RefObject<HTMLElement>,
  signature: string,
  options: FlipListOptions = {}
): void {
  const {
    enabled = true,
    maxAnimatedItems = 12,
    duration = 220,
    easing = MOTION_EASE_OUT,
    itemSelector = '[data-flip-key]',
    keyAttr = 'flipKey',
    exitAnimation = false,
    enterAnimation = exitAnimation,
    resetOnResize = false,
  } = options;

  const prevRef = useRef(new Map<string, FlipSnapshot>());
  const runningGhostsRef = useRef(new Map<Animation, () => void>());
  const hasMountedRef = useRef(false);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const starts = new Map<string, { x: number; y: number }>();
    for (const [key, snap] of prevRef.current) {
      const progress = snap.animation?.effect?.getComputedTiming().progress ?? 1;
      starts.set(key, {
        x: snap.x + (snap.dx ?? 0) * (1 - progress),
        y: snap.y + (snap.dy ?? 0) * (1 - progress),
      });
      snap.animation?.cancel();
    }

    const bounds = container.getBoundingClientRect();
    const scrollLeft = container.scrollLeft;
    const scrollTop = container.scrollTop;
    const current = new Map<
      string,
      { el: HTMLElement; x: number; y: number; width: number; height: number; opacity: string }
    >();
    for (const el of container.querySelectorAll<HTMLElement>(itemSelector)) {
      const key = el.dataset[keyAttr];
      if (!key) continue;
      const rect = el.getBoundingClientRect();
      current.set(key, {
        el,
        x: rect.left - bounds.left + scrollLeft,
        y: rect.top - bounds.top + scrollTop,
        width: rect.width,
        height: rect.height,
        opacity: getComputedStyle(el).opacity,
      });
    }

    const nextSnaps = new Map<string, FlipSnapshot>();
    const reduceMotion = prefersReducedMotion();
    const canAnimate = hasMountedRef.current && enabled && typeof container.animate === 'function';
    const shouldFlip = canAnimate && !reduceMotion;

    const removed =
      canAnimate && exitAnimation
        ? [...prevRef.current].filter(([key]) => !current.has(key))
        : [];

    if (removed.length > 0 && removed.length <= maxAnimatedItems) {
      removed.forEach(([key, snap], index) => {
        const start = starts.get(key) ?? { x: snap.x, y: snap.y };
        const ghost = snap.el.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id');
        ghost.removeAttribute(`data-${keyAttr.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`);
        ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
        ghost
          .querySelectorAll('.confirm-overlay, [role="dialog"], [role="menu"]')
          .forEach((el) => el.remove());
        ghost.classList.add('flip-removal-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        Object.assign(ghost.style, {
          left: `${start.x}px`,
          top: `${start.y}px`,
          width: `${snap.width}px`,
          height: `${snap.height}px`,
          opacity: snap.opacity,
          margin: '0',
        });
        container.prepend(ghost);

        const stagger = reduceMotion ? 0 : Math.min(index * 20, 60);
        const frames: Keyframe[] = reduceMotion
          ? [
              { opacity: snap.opacity, transform: 'none' },
              { opacity: 0, transform: 'none' },
            ]
          : [
              { opacity: snap.opacity, transform: 'none' },
              { opacity: 0, transform: 'scale(0.97)' },
            ];
        const animation = ghost.animate(frames, {
          duration: reduceMotion ? 90 : 140,
          delay: stagger,
          easing: reduceMotion ? 'ease-out' : MOTION_EASE_OUT,
          fill: 'forwards',
        });
        const cleanup = () => {
          ghost.remove();
          runningGhostsRef.current.delete(animation);
        };
        runningGhostsRef.current.set(animation, cleanup);
        animation.onfinish = animation.oncancel = cleanup;
      });
    }

    const added: Array<{ key: string; el: HTMLElement }> = [];
    const moves: Array<{
      key: string;
      el: HTMLElement;
      x: number;
      y: number;
      width: number;
      height: number;
      opacity: string;
      dx: number;
      dy: number;
    }> = [];
    for (const [key, item] of current) {
      const start = starts.get(key);
      if (!start) {
        if (canAnimate && enterAnimation) {
          added.push({ key, el: item.el });
        }
      } else if (shouldFlip) {
        const dx = start.x - item.x;
        const dy = start.y - item.y;
        if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
          moves.push({ key, ...item, dx, dy });
        }
      }
      nextSnaps.set(key, {
        el: item.el,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        opacity: item.opacity,
      });
    }

    if (shouldFlip && moves.length > 0 && moves.length <= maxAnimatedItems) {
      const moveDelay = removed.length > 0 ? 80 : 0;
      for (const move of moves) {
        const animation = move.el.animate(
          [{ transform: `translate(${move.dx}px, ${move.dy}px)` }, { transform: 'none' }],
          { duration, delay: moveDelay, easing, fill: 'backwards' }
        );
        nextSnaps.set(move.key, {
          el: move.el,
          x: move.x,
          y: move.y,
          width: move.width,
          height: move.height,
          opacity: move.opacity,
          animation,
          dx: move.dx,
          dy: move.dy,
        });
      }
    }

    if (added.length > 0 && added.length <= maxAnimatedItems) {
      added.forEach(({ el }, index) => {
        const stagger = reduceMotion ? 0 : Math.min(index * 30, 90);
        const enterFrames: Keyframe[] = reduceMotion
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(-6px) scale(0.97)' },
              { opacity: 1, transform: 'none' },
            ];
        el.animate(enterFrames, {
          duration: reduceMotion ? 120 : 200,
          delay: stagger,
          easing: reduceMotion ? 'ease-out' : MOTION_EASE_OUT,
          fill: 'backwards',
        });
        triggerArrivalFlash(el);
      });
    }

    prevRef.current = nextSnaps;
    hasMountedRef.current = true;
  }, [signature, enabled, maxAnimatedItems, duration, easing, itemSelector, keyAttr, exitAnimation, enterAnimation]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!resetOnResize || !container || typeof ResizeObserver === 'undefined') return;
    let width = container.getBoundingClientRect().width;
    const observer = new ResizeObserver(() => {
      const bounds = container.getBoundingClientRect();
      if (Math.abs(bounds.width - width) < 1) return;
      width = bounds.width;
      // A resize is a new layout baseline, not an insertion/removal. Cancel
      // stale motion before measuring so the next toggle starts on screen.
      for (const snap of prevRef.current.values()) snap.animation?.cancel();
      for (const [key, snap] of prevRef.current) {
        if (!snap.el.isConnected) { prevRef.current.delete(key); continue; }
        const rect = snap.el.getBoundingClientRect();
        prevRef.current.set(key, {
          ...snap, x: rect.left - bounds.left + container.scrollLeft,
          y: rect.top - bounds.top + container.scrollTop,
          width: rect.width, height: rect.height,
          animation: undefined, dx: undefined, dy: undefined,
        });
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, resetOnResize]);

  useEffect(() => {
    return () => {
      for (const snap of prevRef.current.values()) snap.animation?.cancel();
      prevRef.current.clear();
      for (const [animation, cleanup] of runningGhostsRef.current) {
        animation.cancel();
        cleanup();
      }
      runningGhostsRef.current.clear();
    };
  }, []);
}
