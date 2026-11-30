const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'spm',
  'from',
  'vd_source',
  'share_source',
  'share_medium',
  'fbclid',
  'gclid',
]);

export function isTrackableUrl(url?: string): boolean {
  if (!url) return false;
  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('devtools://')
  ) {
    return false;
  }
  return true;
}

/**
 * Compute canonical deduplication key for a URL.
 * - ONES issue URLs across different views/filters share key `ones:issue:<DISPLAY-ID>`
 * - Figma design URLs key by fileKey + node-id
 * - Generic URLs strip tracking params and plain anchor hashes (preserving SPA `#/...` routes)
 */
export function getCanonicalUrlKey(rawUrl: string, normalize = true): string {
  if (!rawUrl) return '';
  if (!normalize) return rawUrl;

  try {
    const u = new URL(rawUrl);

    // 1. ONES issue canonicalization (same issue opened from different filter/project views)
    if (u.hostname.includes('ones.cn')) {
      const issueMatch = rawUrl.match(/\/issue\/([A-Za-z]+-\d+)/i);
      if (issueMatch) {
        return `ones:issue:${issueMatch[1].toUpperCase()}`;
      }
    }

    // 2. Figma design/file canonicalization (file key + node-id)
    if (u.hostname.includes('figma.com')) {
      const figmaMatch = u.pathname.match(/^\/(design|file|proto|board)\/([^/]+)/i);
      if (figmaMatch) {
        const nodeId = u.searchParams.get('node-id') || '';
        return `figma:${figmaMatch[1].toLowerCase()}:${figmaMatch[2]}:${nodeId}`;
      }
    }

    // 3. Generic URL normalization
    const keptParams: Array<[string, string]> = [];
    u.searchParams.forEach((value, key) => {
      if (!TRACKING_PARAMS.has(key.toLowerCase())) {
        keptParams.push([key, value]);
      }
    });
    keptParams.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));

    const query = keptParams.length
      ? '?' + keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
      : '';

    // Preserve SPA hash routes like `#/team/...`, drop simple fragment anchors like `#section-1`
    const hash = u.hash.startsWith('#/') || u.hash.startsWith('#!/') ? u.hash : '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';

    return `${u.protocol}//${u.host.toLowerCase()}${pathname}${query}${hash}`;
  } catch {
    return rawUrl;
  }
}

export function getDomainLabel(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
