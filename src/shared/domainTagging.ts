import type { AppState, DomainTaggingState, TagBadge } from './types';

export function getTagHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase().replace(/\.$/, '') : null;
  } catch { return null; }
}

export function isTagHost(host: string): boolean {
  return Boolean(host && !['__proto__', 'constructor', 'prototype'].includes(host) && getTagHost(`https://${host}/`) === host);
}

/** Keep saved labels when loading older backups; discard retired reminder activity. */
export function sanitizeDomainTagging(raw: unknown): DomainTaggingState {
  const source = raw as Partial<DomainTaggingState> | null;
  const hosts: DomainTaggingState['hosts'] = {};
  if (source?.hosts && typeof source.hosts === 'object') {
    for (const [host, record] of Object.entries(source.hosts)) {
      if (!isTagHost(host) || !record || typeof record !== 'object') continue;
      const tag = record.tag;
      const label = typeof tag?.label === 'string' ? tag.label.trim().slice(0, 80) : '';
      if (!label) continue;
      hosts[host] = { tag: { label, tone: ['deep', 'medium', 'soft', 'subtle'].includes(tag!.tone) ? tag!.tone : 'medium' } };
    }
  }
  return { hosts };
}

export function getDomainTag(state: Pick<AppState, 'domainTagging'>, url: string): TagBadge | null {
  const host = getTagHost(url);
  return host && isTagHost(host) ? state.domainTagging?.hosts[host]?.tag ?? null : null;
}

export function refreshDomainTags(state: AppState): void {
  for (const tab of Object.values(state.tabs)) tab.domainTag = getDomainTag(state, tab.url);
}

/** Shared by the background and the local demo runtime; no browser APIs or network. */
export function setDomainTag(state: AppState, host: string, tag: TagBadge | null): boolean {
  if (!isTagHost(host) || (tag && (!tag.label.trim() || tag.label.trim().length > 80))) return false;
  state.domainTagging ??= { hosts: {} };
  if (tag) state.domainTagging.hosts[host] = { tag: { label: tag.label.trim(), tone: tag.tone } };
  else delete state.domainTagging.hosts[host];
  refreshDomainTags(state);
  return true;
}
