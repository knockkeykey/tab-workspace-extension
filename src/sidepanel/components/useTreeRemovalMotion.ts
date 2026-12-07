import { useLayoutEffect, useRef, type RefObject } from 'react';
import { MOTION_EASE_OUT } from '../../shared/motion';
import type { TreeTabItem, WorkspaceTreeRow } from '../../shared/tree';

type RowSnapshot = {
  element: HTMLElement;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: string;
  backgroundLeft: string;
  motion?: { animation: Animation; dx: number; dy: number };
};

const BATCH_ROW_THRESHOLD = 8;

function collectTabInfo(
  rows: WorkspaceTreeRow[],
  tabIds: Set<string>,
  collapsedMap: Map<number, boolean>,
  descendantsByParent: Map<number, Set<string>>
): void {
  const visit = (item: TreeTabItem, ancestors: number[]) => {
    const key = `tab:${item.node.tabId}`;
    tabIds.add(key);
    collapsedMap.set(item.node.tabId, Boolean(item.node.collapsed));
    for (const ancestorId of ancestors) {
      let set = descendantsByParent.get(ancestorId);
      if (!set) {
        set = new Set();
        descendantsByParent.set(ancestorId, set);
      }
      set.add(key);
    }
    const nextAncestors = [...ancestors, item.node.tabId];
    item.children.forEach((child) => visit(child, nextAncestors));
  };
  rows.forEach((row) => {
    if (row.kind === 'tab') visit(row.item, []);
  });
}

export function useTreeRemovalMotion(
  treeRef: RefObject<HTMLDivElement>,
  rows: WorkspaceTreeRow[],
  forceExpanded: boolean,
  indent: number,
  motionEnabled = true
): void {
  const previous = useRef(new Map<string, RowSnapshot>());
  const prevCollapsed = useRef(new Map<number, boolean>());
  const prevIndent = useRef(indent);
  const hasHydrated = useRef(false);
  const running = useRef(new Map<Animation, () => void>());

  const tabKey = (item: TreeTabItem): string =>
    `${item.node.tabId}:${item.node.collapsed}[${item.children.map(tabKey).join(',')}]`;
  const structure =
    `${forceExpanded}:${indent}:` +
    rows
      .map((row) => (row.kind === 'tab' ? tabKey(row.item) : `divider:${row.divider.id}`))
      .join('|');

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;

    // Continue from the on-screen position when a second change interrupts a move.
    const position = (snapshot: RowSnapshot) => {
      const progress = snapshot.motion?.animation.effect?.getComputedTiming().progress ?? 1;
      return {
        x: snapshot.x + (snapshot.motion?.dx ?? 0) * (1 - progress),
        y: snapshot.y + (snapshot.motion?.dy ?? 0) * (1 - progress),
      };
    };
    const starts = new Map(
      [...previous.current].map(([key, snapshot]) => [key, position(snapshot)])
    );
    for (const snapshot of previous.current.values()) snapshot.motion?.animation.cancel();

    const bounds = tree.getBoundingClientRect();
    const current = new Map<string, RowSnapshot>();
    for (const element of tree.querySelectorAll<HTMLElement>('[data-tree-motion]')) {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      current.set(element.dataset.treeMotion!, {
        element,
        x: rect.left - bounds.left,
        y: rect.top - bounds.top,
        width: rect.width,
        height: rect.height,
        opacity: style.opacity,
        backgroundLeft: style.getPropertyValue('--row-bg-left'),
      });
    }

    const tabIds = new Set<string>();
    const collapsedMap = new Map<number, boolean>();
    const descendantsByParent = new Map<number, Set<string>>();
    collectTabInfo(rows, tabIds, collapsedMap, descendantsByParent);

    // Suppress motion on initial hydration or when explicitly muted (e.g. searching / window switch).
    if (!hasHydrated.current || !motionEnabled) {
      hasHydrated.current = true;
      previous.current = current;
      prevCollapsed.current = collapsedMap;
      prevIndent.current = indent;
      return;
    }

    const indentChanged = Math.abs(prevIndent.current - indent) >= 0.5;

    const removed = [...previous.current].filter(
      ([key]) => key.startsWith('tab:') && !tabIds.has(key)
    );
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = typeof tree.animate === 'function';

    const play = (
      element: HTMLElement,
      frames: Keyframe[],
      options: KeyframeAnimationOptions,
      cleanup = () => {}
    ) => {
      const animation = element.animate(frames, options);
      tree.classList.add('is-removing');
      const finish = () => {
        cleanup();
        running.current.delete(animation);
        if (!running.current.size) {
          tree.classList.remove('is-removing');
          tree.dispatchEvent(new Event('tree-motion-end'));
        }
      };
      running.current.set(animation, finish);
      animation.onfinish = animation.oncancel = finish;
      return animation;
    };

    if (removed.length && canAnimate) {
      // Exact removal contract: ghost exit + delayed FLIP for surviving rows.
      for (const [key, snapshot] of removed) {
        const ghost = snapshot.element.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id');
        ghost.removeAttribute('data-tree-motion');
        ghost.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
        ghost.classList.add('tree-removal-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        const start = starts.get(key)!;
        Object.assign(ghost.style, {
          left: `${start.x}px`,
          top: `${start.y}px`,
          width: `${snapshot.width}px`,
          height: `${snapshot.height}px`,
          opacity: snapshot.opacity,
        });
        ghost.style.setProperty('--row-bg-left', snapshot.backgroundLeft);
        tree.append(ghost);
        play(
          ghost,
          [
            { opacity: snapshot.opacity, transform: 'none' },
            { opacity: 0, transform: reduceMotion ? 'none' : 'translateX(8px) scale(0.98)' },
          ],
          { duration: reduceMotion ? 80 : 140, easing: 'ease-out', fill: 'forwards' },
          () => ghost.remove()
        );
      }
      if (!reduceMotion && !indentChanged) {
        for (const [key, snapshot] of current) {
          const start = starts.get(key);
          if (!start) continue;
          const dx = start.x - snapshot.x;
          const dy = start.y - snapshot.y;
          if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
          const animation = play(
            snapshot.element,
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: 260, delay: 60, easing: MOTION_EASE_OUT, fill: 'backwards' }
          );
          snapshot.motion = { animation, dx, dy };
        }
      }
    } else if (!reduceMotion && canAnimate && !indentChanged) {
      // Non-removal structural changes: insertion, reorder/reparent, subtree expand/collapse.
      const expandedChildKeys = new Set<string>();
      for (const [tabId, isCollapsedNow] of collapsedMap) {
        if (prevCollapsed.current.get(tabId) === true && !isCollapsedNow) {
          const descendants = descendantsByParent.get(tabId);
          if (descendants) {
            for (const key of descendants) expandedChildKeys.add(key);
          }
        }
      }

      const added: Array<[string, RowSnapshot, boolean]> = [];
      const moved: Array<[string, RowSnapshot, number, number]> = [];
      for (const [key, snapshot] of current) {
        const start = starts.get(key);
        if (!start) {
          if (key.startsWith('tab:')) {
            added.push([key, snapshot, expandedChildKeys.has(key)]);
          }
          continue;
        }
        const dx = start.x - snapshot.x;
        const dy = start.y - snapshot.y;
        if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
          moved.push([key, snapshot, dx, dy]);
        }
      }

      const totalChanged = added.length + moved.length;
      if (totalChanged > BATCH_ROW_THRESHOLD) {
        // Batch degradation: calm container fade instead of chaotic per-row flying.
        play(
          tree,
          [{ opacity: 0.72 }, { opacity: 1 }],
          { duration: 160, easing: MOTION_EASE_OUT }
        );
      } else {
        for (const [, snapshot, dx, dy] of moved) {
          const animation = play(
            snapshot.element,
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: 220, easing: MOTION_EASE_OUT, fill: 'backwards' }
          );
          snapshot.motion = { animation, dx, dy };
        }
        for (const [, snapshot, isFromExpand] of added) {
          play(
            snapshot.element,
            [
              { opacity: 0.01, transform: isFromExpand ? 'translateY(-6px)' : 'translateY(-4px)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: isFromExpand ? 170 : 180, easing: MOTION_EASE_OUT }
          );
          // Genuine new/moved-in tab gets a soft single arrival flash (never on subtree expand).
          if (!isFromExpand) {
            const el = snapshot.element;
            el.classList.remove('causal-arrival-flash');
            void el.offsetWidth;
            el.classList.add('causal-arrival-flash');
            const clearFlash = () => el.classList.remove('causal-arrival-flash');
            el.addEventListener('animationend', clearFlash, { once: true });
          }
        }
      }
    }

    previous.current = current;
    prevCollapsed.current = collapsedMap;
    prevIndent.current = indent;
  }, [structure, motionEnabled]);

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const observer = new ResizeObserver(() => {
      if (running.current.size) return;
      const bounds = tree.getBoundingClientRect();
      for (const snapshot of previous.current.values()) {
        const rect = snapshot.element.getBoundingClientRect();
        Object.assign(snapshot, {
          x: rect.left - bounds.left,
          y: rect.top - bounds.top,
          width: rect.width,
          height: rect.height,
        });
      }
    });
    observer.observe(tree);
    return () => {
      observer.disconnect();
      for (const [animation, cleanup] of running.current) {
        animation.cancel();
        cleanup();
      }
      previous.current.clear();
    };
  }, []);
}

export const useTreeMotion = useTreeRemovalMotion;
