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

  let watchedRules: DomRuleInput[] = [];
  let lastDomResult = '';
  let domTimer: number | null = null;

  const evaluateDomRules = (rules: DomRuleInput[]) => {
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

    return { matchedIds, url: location.href };
  };

  // SPA detail fields may mount after the background's bounded retries, or
  // change without navigation. Watch only pages with candidate DOM rules and
  // notify only when the matching result changes, rather than on every mutation.
  const domObserver = new MutationObserver(() => {
    if (domTimer !== null) return;
    domTimer = window.setTimeout(() => {
      domTimer = null;
      const result = evaluateDomRules(watchedRules);
      const signature = JSON.stringify(result);
      if (signature === lastDomResult) return;
      lastDomResult = signature;
      chrome.runtime.sendMessage({ type: 'CONTENT_DOM_RULES_CHANGED', url: result.url }).catch(() => {});
    }, 250);
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'EVAL_DOM_RULES' && Array.isArray(message.rules)) {
      watchedRules = message.rules as DomRuleInput[];
      domObserver.disconnect();
      if (domTimer !== null) {
        window.clearTimeout(domTimer);
        domTimer = null;
      }
      const result = evaluateDomRules(watchedRules);
      lastDomResult = JSON.stringify(result);
      if (watchedRules.length > 0) {
        domObserver.observe(document, {
          subtree: true, childList: true, characterData: true, attributes: true,
        });
      }
      sendResponse(result);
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

  // Notify background when a page element (e.g. video player, embedded iframe) enters/exits HTML5 fullscreen
  const isElementFullscreen = (): boolean =>
    Boolean(
      document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement
    );

  let lastFullscreen = isElementFullscreen();

  const notifyFullscreenState = (force = false) => {
    const fullscreen = isElementFullscreen();
    if (!force && fullscreen === lastFullscreen) return;
    lastFullscreen = fullscreen;
    chrome.runtime
      .sendMessage({ type: 'CONTENT_FULLSCREEN_CHANGED', fullscreen })
      .catch(() => {});
  };

  document.addEventListener('fullscreenchange', () => notifyFullscreenState());
  document.addEventListener('webkitfullscreenchange', () => notifyFullscreenState());
  window.addEventListener('pagehide', () => {
    if (!lastFullscreen) return;
    lastFullscreen = false;
    chrome.runtime
      .sendMessage({ type: 'CONTENT_FULLSCREEN_CHANGED', fullscreen: false })
      .catch(() => {});
  });

  if (lastFullscreen) {
    notifyFullscreenState(true);
  }
}
