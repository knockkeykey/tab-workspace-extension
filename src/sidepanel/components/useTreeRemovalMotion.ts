import { useLayoutEffect, useRef, type RefObject } from 'react';
import { MOTION_EASE_OUT, triggerArrivalFlash } from '../../shared/motion';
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
  const prevHeightRef = useRef<number | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);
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
    const startHeight =
      heightAnimRef.current && heightAnimRef.current.playState === 'running'
        ? tree.getBoundingClientRect().height
        : prevHeightRef.current;
    heightAnimRef.current?.cancel();
    heightAnimRef.current = null;
    for (const snapshot of previous.current.values()) snapshot.motion?.animation.cancel();

    const bounds = tree.getBoundingClientRect();
    const nextHeight = bounds.height;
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
      prevHeightRef.current = nextHeight;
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

    if (removed.length && canAnimate) {
      // Exact removal contract: responsive ease-out ghost dismissal + staged FLIP for surviving rows.
      removed.forEach(([key, snapshot], index) => {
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
        tree.prepend(ghost);
        const stagger = reduceMotion ? 0 : Math.min(index * 18, 72);
        const exitFrames: Keyframe[] = reduceMotion
          ? [
              { opacity: snapshot.opacity, transform: 'none' },
              { opacity: 0, transform: 'none' },
            ]
          : [
              { opacity: snapshot.opacity, transform: 'none' },
              { opacity: 0, transform: 'scale(0.97)' },
            ];
        play(
          ghost,
          exitFrames,
          {
            duration: reduceMotion ? 90 : 130,
            delay: stagger,
            easing: reduceMotion ? 'ease-out' : MOTION_EASE_OUT,
            fill: 'forwards',
          },
          () => ghost.remove()
        );
      });
      if (!reduceMotion && !indentChanged) {
        for (const [, snapshot, dx, dy] of moved) {
          const animation = play(
            snapshot.element,
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: 210, delay: 75, easing: MOTION_EASE_OUT, fill: 'backwards' }
          );
          snapshot.motion = { animation, dx, dy };
        }
        // Hold container height while deleted row fades out, then shrink in lockstep with surviving rows.
        if (startHeight !== null && Math.abs(startHeight - nextHeight) >= 1) {
          const hAnim = play(
            tree,
            [{ height: `${startHeight}px` }, { height: `${nextHeight}px` }],
            { duration: 210, delay: 75, easing: MOTION_EASE_OUT, fill: 'backwards' },
            () => {
              if (heightAnimRef.current === hAnim) heightAnimRef.current = null;
            }
          );
          heightAnimRef.current = hAnim;
        }
      }
      // If a commit both removed and restored/added tabs (e.g. Undo/Redo swap), still highlight arrivals.
      if (added.length > 0 && added.length <= BATCH_ROW_THRESHOLD) {
        for (const [, snapshot, isFromExpand] of added) {
          if (!reduceMotion && !indentChanged) {
            play(
              snapshot.element,
              [
                { opacity: 0.01, transform: 'translateY(-5px) scale(0.98)' },
                { opacity: 1, transform: 'none' },
              ],
              { duration: 190, delay: 55, easing: MOTION_EASE_OUT, fill: 'backwards' }
            );
          }
          if (!isFromExpand) {
            triggerArrivalFlash(snapshot.element);
          }
        }
      }
    } else if (canAnimate && !indentChanged) {
      // Non-removal structural changes: insertion/restore, reorder/reparent, subtree expand/collapse.
      const totalChanged = added.length + moved.length;
      if (reduceMotion) {
        // Reduced motion: skip spatial FLIP, keep arrival highlight on genuinely added/restored tabs.
        if (added.length <= BATCH_ROW_THRESHOLD) {
          for (const [, snapshot, isFromExpand] of added) {
            if (!isFromExpand) {
              triggerArrivalFlash(snapshot.element);
            }
          }
        }
      } else if (totalChanged > BATCH_ROW_THRESHOLD) {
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

        // Highlight the primary moved row on reorder/reparent so the user sees which row landed where.
        if (added.length === 0 && moved.length > 0) {
          const reparented = moved.filter(([key, , dx]) => key.startsWith('tab:') && Math.abs(dx) >= 4);
          if (reparented.length > 0 && reparented.length <= 3) {
            for (const [, snapshot] of reparented) {
              triggerArrivalFlash(snapshot.element);
            }
          } else if (moved.length >= 2) {
            const tabMoves = moved.filter(([key]) => key.startsWith('tab:'));
            const positives = tabMoves.filter(([, , , dy]) => dy > 0.5);
            const negatives = tabMoves.filter(([, , , dy]) => dy < -0.5);
            // A single row jumping across siblings moves opposite to all neighbors it crossed.
            const primary =
              positives.length === 1 && negatives.length >= 1
                ? positives[0]
                : negatives.length === 1 && positives.length >= 1
                  ? negatives[0]
                  : null;
            if (primary) {
              triggerArrivalFlash(primary[1].element);
            }
          }
        }

        for (const [, snapshot, isFromExpand] of added) {
          play(
            snapshot.element,
            [
              {
                opacity: 0.01,
                transform: isFromExpand ? 'translateY(-5px)' : 'translateY(-5px) scale(0.98)',
              },
              { opacity: 1, transform: 'none' },
            ],
            { duration: isFromExpand ? 160 : 190, easing: MOTION_EASE_OUT }
          );
          // Genuine new/moved-in/restored tab gets a soft single arrival flash (never on subtree expand).
          if (!isFromExpand) {
            triggerArrivalFlash(snapshot.element);
          }
        }
        if (startHeight !== null && Math.abs(startHeight - nextHeight) >= 1) {
          const hAnim = play(
            tree,
            [{ height: `${startHeight}px` }, { height: `${nextHeight}px` }],
            { duration: 210, easing: MOTION_EASE_OUT },
            () => {
              if (heightAnimRef.current === hAnim) heightAnimRef.current = null;
            }
          );
          heightAnimRef.current = hAnim;
        }
      }
    }

    previous.current = current;
    prevCollapsed.current = collapsedMap;
    prevIndent.current = indent;
    prevHeightRef.current = nextHeight;
  }, [structure, motionEnabled]);

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const observer = new ResizeObserver(() => {
      if (running.current.size) return;
      const bounds = tree.getBoundingClientRect();
      prevHeightRef.current = bounds.height;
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
