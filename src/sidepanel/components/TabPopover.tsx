import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Keep tab popovers inside the viewport, including deeply indented rows. */
export const TabPopover: React.FC<{
  anchor: HTMLButtonElement;
  className?: string;
  role: 'menu' | 'dialog';
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ anchor, className = '', role, label, onClose, children }) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = ref.current;
    if (!popup) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const colors = getComputedStyle(anchor);
      for (const attribute of ['data-ws-color', 'data-theme']) {
        const value = anchor.closest(`[${attribute}]`)?.getAttribute(attribute);
        if (value) popup.setAttribute(attribute, value);
      }
      for (const key of ['--ws-accent', '--ws-rgb', '--ws-active-bg']) {
        popup.style.setProperty(key, colors.getPropertyValue(key));
      }
      popup.style.left = `${Math.max(8, Math.min(rect.right - popup.offsetWidth, window.innerWidth - popup.offsetWidth - 8))}px`;
      const below = rect.bottom + 4;
      const fitsBelow = below + popup.offsetHeight <= window.innerHeight - 8;
      popup.dataset.placement = fitsBelow ? 'bottom' : 'top';
      popup.style.top = `${Math.max(8, Math.min(
        fitsBelow ? below : rect.top - popup.offsetHeight - 4,
        window.innerHeight - popup.offsetHeight - 8
      ))}px`;
    };
    position();
    const resizeObserver = new ResizeObserver(position);
    resizeObserver.observe(popup);
    if (!popup.contains(document.activeElement)) {
      popup.querySelector<HTMLElement>('input, button')?.focus();
    }
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [anchor]);

  useEffect(() => {
    const dismiss = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      className={`popover-menu tab-popover ${className}`}
      role={role}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !anchor.contains(e.relatedTarget as Node | null)) onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          anchor.focus();
        }
        if (role !== 'menu' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1
          : (current + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      {children}
    </div>,
    document.body
  );
};
