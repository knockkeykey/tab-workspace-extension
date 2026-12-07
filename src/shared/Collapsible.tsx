import React, { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './motion';

interface CollapsibleProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  durationMs?: number;
  /** Keep children mounted while closed (default false unmounts after close animation). */
  keepMounted?: boolean;
}

type CollapseState = 'open' | 'opening' | 'closing' | 'closed';

/**
 * Smooth CSS grid-row collapsible container:
 * - No animation on initial mount
 * - Sets overflow: visible once settled in "open" so nested popovers never clip
 * - Respects prefers-reduced-motion
 */
export const Collapsible: React.FC<CollapsibleProps> = ({
  open,
  children,
  className,
  durationMs = 210,
  keepMounted = false,
}) => {
  const [state, setState] = useState<CollapseState>(open ? 'open' : 'closed');
  const [rendered, setRendered] = useState(open || keepMounted);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      setState(open ? 'open' : 'closed');
      setRendered(open || keepMounted);
      return;
    }

    if (prefersReducedMotion()) {
      setState(open ? 'open' : 'closed');
      setRendered(open || keepMounted);
      return;
    }

    if (open) {
      setRendered(true);
      setState('closing');
      let raf2 = 0;
      let timer = 0;
      const raf1 = requestAnimationFrame(() => {
        setState('opening');
        raf2 = requestAnimationFrame(() => {
          timer = window.setTimeout(() => setState('open'), durationMs);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        window.clearTimeout(timer);
      };
    }

    setState('closing');
    const timer = window.setTimeout(() => {
      setState('closed');
      if (!keepMounted) setRendered(false);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [open, durationMs, keepMounted]);

  if (!rendered) return null;

  return (
    <div
      className={className ? `collapsible-panel ${className}` : 'collapsible-panel'}
      data-state={state}
      aria-hidden={state === 'closed' || state === 'closing' ? true : undefined}
    >
      <div className="collapsible-panel-inner">{children}</div>
    </div>
  );
};
