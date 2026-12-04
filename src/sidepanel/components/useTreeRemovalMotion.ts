import { useLayoutEffect, useRef, type RefObject } from 'react';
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

export function useTreeRemovalMotion(
  treeRef: RefObject<HTMLDivElement>, rows: WorkspaceTreeRow[], forceExpanded: boolean, indent: number
): void {
  const previous = useRef(new Map<string, RowSnapshot>());
  const running = useRef(new Map<Animation, () => void>());
  const tabKey = (item: TreeTabItem): string =>
    `${item.node.tabId}:${item.node.collapsed}[${item.children.map(tabKey).join(',')}]`;
  const structure = `${forceExpanded}:${indent}:` + rows.map(row =>
    row.kind === 'tab' ? tabKey(row.item) : `divider:${row.divider.id}`
  ).join('|');

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    // Continue from the on-screen position when a second close interrupts a move.
    const position = (snapshot: RowSnapshot) => {
      const progress = snapshot.motion?.animation.effect?.getComputedTiming().progress ?? 1;
      return {
        x: snapshot.x + (snapshot.motion?.dx ?? 0) * (1 - progress),
        y: snapshot.y + (snapshot.motion?.dy ?? 0) * (1 - progress),
      };
    };
    const starts = new Map([...previous.current].map(([key, snapshot]) => [key, position(snapshot)]));
    for (const snapshot of previous.current.values()) snapshot.motion?.animation.cancel();

    const bounds = tree.getBoundingClientRect();
    const current = new Map<string, RowSnapshot>();
    for (const element of tree.querySelectorAll<HTMLElement>('[data-tree-motion]')) {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      current.set(element.dataset.treeMotion!, {
        element, x: rect.left - bounds.left, y: rect.top - bounds.top,
        width: rect.width, height: rect.height, opacity: style.opacity,
        backgroundLeft: style.getPropertyValue('--row-bg-left'),
      });
    }
    const tabIds = new Set<string>();
    const collect = (item: TreeTabItem) => {
      tabIds.add(`tab:${item.node.tabId}`);
      item.children.forEach(collect);
    };
    rows.forEach(row => { if (row.kind === 'tab') collect(row.item); });
    const removed = [...previous.current].filter(([key]) => key.startsWith('tab:') && !tabIds.has(key));
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const play = (element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions, cleanup = () => {}) => {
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

    if (removed.length && typeof tree.animate === 'function') {
      for (const [key, snapshot] of removed) {
        const ghost = snapshot.element.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id');
        ghost.removeAttribute('data-tree-motion');
        ghost.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
        ghost.classList.add('tree-removal-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        const start = starts.get(key)!;
        Object.assign(ghost.style, {
          left: `${start.x}px`, top: `${start.y}px`, width: `${snapshot.width}px`,
          height: `${snapshot.height}px`, opacity: snapshot.opacity,
        });
        ghost.style.setProperty('--row-bg-left', snapshot.backgroundLeft);
        tree.append(ghost);
        play(ghost, [
          { opacity: snapshot.opacity, transform: 'none' },
          { opacity: 0, transform: reduceMotion ? 'none' : 'translateX(8px) scale(0.98)' },
        ], { duration: reduceMotion ? 80 : 140, easing: 'ease-out', fill: 'forwards' }, () => ghost.remove());
      }
      if (!reduceMotion) for (const [key, snapshot] of current) {
        const start = starts.get(key);
        if (!start) continue;
        const dx = start.x - snapshot.x;
        const dy = start.y - snapshot.y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        const animation = play(snapshot.element, [
          { transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' },
        ], { duration: 260, delay: 60, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' });
        snapshot.motion = { animation, dx, dy };
      }
    }
    previous.current = current;
  }, [structure]);

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const observer = new ResizeObserver(() => {
      if (running.current.size) return;
      const bounds = tree.getBoundingClientRect();
      for (const snapshot of previous.current.values()) {
        const rect = snapshot.element.getBoundingClientRect();
        Object.assign(snapshot, { x: rect.left - bounds.left, y: rect.top - bounds.top,
          width: rect.width, height: rect.height });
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
