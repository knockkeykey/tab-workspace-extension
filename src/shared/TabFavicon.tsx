import React, { useState } from 'react';
import { Globe } from 'lucide-react';

interface TabFaviconProps {
  src?: string;
  className?: string;
  style?: React.CSSProperties;
  size?: number;
  fallback?: React.ReactNode;
}

function FaviconImage({ src, className, style, size = 15, fallback }: TabFaviconProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return <>{fallback ?? <Globe size={size} className={className} style={style} aria-hidden="true" />}</>;
  }

  return <img src={src} className={className} style={style} width={size} height={size}
    alt="" draggable={false} onError={() => setFailed(true)} />;
}

export function TabFavicon(props: TabFaviconProps) {
  const src = props.src?.trim();
  // A changed URL gets a fresh attempt, even after the previous icon failed.
  return <FaviconImage key={src} {...props} src={src} />;
}
