import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { PromoStudio } from './PromoStudio';
import './demo.css';

export const App: React.FC = () => {
  const [chromeHidden, setChromeHidden] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && chromeHidden) {
        setChromeHidden(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chromeHidden]);

  return (
    <div className="demo-root">
      {!chromeHidden && (
        <header className="demo-topbar">
          <div className="demo-topbar-left">
            <div className="demo-brand">
              <span className="demo-brand-dot">
                <Sparkles size={13} />
              </span>
              <span className="demo-brand-name">TabSpace · 440×280 / 1280×800 / 1400×560 宣传图工坊</span>
            </div>
            <span className="demo-safe-pill">纯演示数据 · 零污染真实标签页 · 点击画布手写文字可直接修改</span>
          </div>
        </header>
      )}

      <PromoStudio
        chromeHidden={chromeHidden}
        onToggleChromeHidden={() => setChromeHidden((v) => !v)}
      />
    </div>
  );
};
