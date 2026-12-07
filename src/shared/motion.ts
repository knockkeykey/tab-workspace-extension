import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export const MOTION_EASE_OUT = 'cubic-bezier(0.16, 1, 0.3, 1)';
export const MOTION_EASE_STANDARD = 'cubic-bezier(0.2, 0, 0, 1)';
export const MOTION_EASE_IN = 'cubic-bezier(0.4, 0, 1, 1)';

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
  x: number;
  y: number;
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
}

/**
 * Lightweight WAAPI FLIP hook for vertical/grid lists (workspace cards, todos, etc.).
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
  } = options;

  const prevRef = useRef(new Map<string, FlipSnapshot>());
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
    const current = new Map<string, { el: HTMLElement; x: number; y: number }>();
    for (const el of container.querySelectorAll<HTMLElement>(itemSelector)) {
      const key = el.dataset[keyAttr];
      if (!key) continue;
      const rect = el.getBoundingClientRect();
      current.set(key, { el, x: rect.left - bounds.left, y: rect.top - bounds.top });
    }

    const nextSnaps = new Map<string, FlipSnapshot>();
    const shouldAnimate =
      hasMountedRef.current && enabled && !prefersReducedMotion() && typeof container.animate === 'function';

    const moves: Array<{ key: string; el: HTMLElement; x: number; y: number; dx: number; dy: number }> = [];
    for (const [key, item] of current) {
      const start = starts.get(key);
      if (shouldAnimate && start) {
        const dx = start.x - item.x;
        const dy = start.y - item.y;
        if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
          moves.push({ key, el: item.el, x: item.x, y: item.y, dx, dy });
        }
      }
      nextSnaps.set(key, { x: item.x, y: item.y });
    }

    if (shouldAnimate && moves.length > 0 && moves.length <= maxAnimatedItems) {
      for (const move of moves) {
        const animation = move.el.animate(
          [{ transform: `translate(${move.dx}px, ${move.dy}px)` }, { transform: 'none' }],
          { duration, easing, fill: 'backwards' }
        );
        nextSnaps.set(move.key, {
          x: move.x,
          y: move.y,
          animation,
          dx: move.dx,
          dy: move.dy,
        });
      }
    }

    prevRef.current = nextSnaps;
    hasMountedRef.current = true;
  }, [signature, enabled, maxAnimatedItems, duration, easing, itemSelector, keyAttr]);

  useEffect(() => {
    return () => {
      for (const snap of prevRef.current.values()) snap.animation?.cancel();
      prevRef.current.clear();
    };
  }, []);
}
