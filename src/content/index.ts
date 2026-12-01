interface DomRuleInput {
  id: string;
  domSelector?: string;
  domTextPattern: string;
}

declare global {
  interface Window {
    __tabspaceContentLoaded?: boolean;
  }
}

function matchText(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, 'i').test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
}

if (!window.__tabspaceContentLoaded) {
  window.__tabspaceContentLoaded = true;

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'EVAL_DOM_RULES' && Array.isArray(message.rules)) {
      const rules = message.rules as DomRuleInput[];
      const matchedIds: string[] = [];
      let bodyTextCache: string | null = null;

      for (const rule of rules) {
        let text = '';
        if (rule.domSelector && rule.domSelector.trim()) {
          try {
            const els = document.querySelectorAll(rule.domSelector.trim());
            text = Array.from(els)
              .map((el) => el.textContent || '')
              .join(' ');
          } catch {
            text = '';
          }
        } else {
          if (bodyTextCache === null) {
            bodyTextCache = (document.body?.innerText || '').slice(0, 15000);
          }
          text = bodyTextCache;
        }

        if (text && matchText(rule.domTextPattern, text)) {
          matchedIds.push(rule.id);
        }
      }

      sendResponse({ matchedIds });
      return false;
    }
    return false;
  });

  // Notify background on SPA hash/history route transitions (e.g. ONES, Figma)
  let lastHref = location.href;
  let navTimer: number | null = null;

  const notifyIfChanged = () => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    if (navTimer !== null) window.clearTimeout(navTimer);
    navTimer = window.setTimeout(() => {
      chrome.runtime.sendMessage({ type: 'CONTENT_ROUTE_CHANGED', url: location.href }).catch(() => {});
    }, 600);
  };

  window.addEventListener('hashchange', notifyIfChanged);
  window.addEventListener('popstate', notifyIfChanged);
}
