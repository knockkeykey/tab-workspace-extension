import type { AppState, DomainTaggingState, DomainTagRecord, TagBadge } from './types';

export const DOMAIN_VISIT_WINDOW_MS = 7 * 86_400_000;
export const DOMAIN_VISIT_THRESHOLD = 3;
export const DOMAIN_VISIT_DAYS = 2;

export function getTagHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) ? parsed.hostname.toLowerCase().replace(/\.$/, '') : null;
  } catch { return null; }
}

export function isTagHost(host: string): boolean {
  return Boolean(host && !['__proto__', 'constructor', 'prototype'].includes(host) && getTagHost(`https://${host}/`) === host);
}

function dayKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function recentVisits(visits: number[], now: number): number[] {
  const counts = new Map<string, number>();
  return visits.filter(time => Number.isFinite(time) && time > now - DOMAIN_VISIT_WINDOW_MS && time <= now)
    .sort((a, b) => b - a).filter(time => {
    const day = dayKey(time);
    const count = counts.get(day) ?? 0;
    counts.set(day, count + 1);
    return count < DOMAIN_VISIT_THRESHOLD;
  }).sort((a, b) => a - b);
}

export function sanitizeDomainTagging(raw: unknown, now = Date.now()): DomainTaggingState {
  const source = raw as Partial<DomainTaggingState> | null;
  const hosts: DomainTaggingState['hosts'] = {};
  if (source?.hosts && typeof source.hosts === 'object') {
    for (const [host, record] of Object.entries(source.hosts)) {
      if (!isTagHost(host) || !record || typeof record !== 'object') continue;
      const tag = record.tag;
      const label = typeof tag?.label === 'string' ? tag.label.trim().slice(0, 80) : '';
      const visits = recentVisits(Array.isArray(record.visits) ? record.visits : [], now);
      const ignored = record.ignored === true;
      const snoozedUntil = Number.isFinite(record.snoozedUntil) && record.snoozedUntil! > now
        ? record.snoozedUntil : undefined;
      if (!visits.length && !label && !ignored && !snoozedUntil) continue;
      hosts[host] = {
        visits, lastVisitedAt: visits.length ? Math.max(...visits) : 0, ignored, snoozedUntil,
        ...(label ? { tag: { label, tone: ['deep', 'medium', 'soft', 'subtle'].includes(tag!.tone) ? tag!.tone : 'medium' } } : {}),
      };
    }
  }
  return { enabled: source?.enabled !== false, hosts };
}

export function getDomainTag(state: Pick<AppState, 'domainTagging'>, url: string): TagBadge | null {
  const host = getTagHost(url);
  return host && isTagHost(host) ? state.domainTagging?.hosts[host]?.tag ?? null : null;
}

export function refreshDomainTags(state: AppState): void {
  for (const tab of Object.values(state.tabs)) tab.domainTag = getDomainTag(state, tab.url);
}

export interface DomainNavigation {
  url: string;
  frameId: number;
  transitionType: string;
  transitionQualifiers: string[];
  documentLifecycle?: string;
}

/** Only deliberate top-level document navigations; never tab activation or SPA routes. */
export function recordDomainVisit(state: AppState, navigation: DomainNavigation, now = Date.now()): boolean {
  if (navigation.frameId !== 0 ||
    (navigation.documentLifecycle && navigation.documentLifecycle !== 'active') ||
    !['link', 'typed', 'auto_bookmark', 'generated', 'form_submit', 'keyword', 'keyword_generated'].includes(navigation.transitionType) ||
    navigation.transitionQualifiers.some(value => ['forward_back', 'client_redirect'].includes(value))) return false;
  const host = getTagHost(navigation.url);
  if (!host || !isTagHost(host) || state.domainTagging?.enabled === false) return false;
  state.domainTagging = sanitizeDomainTagging(state.domainTagging, now);
  const record = state.domainTagging.hosts[host] ?? { visits: [], lastVisitedAt: 0 };
  // There is no need to retain browsing activity for a labeled or ignored site.
  if (record.tag || record.ignored) return false;
  record.visits = recentVisits([...record.visits, now], now);
  record.lastVisitedAt = now;
  state.domainTagging.hosts[host] = record;
  return true;
}

export function eligibleDomain(record: DomainTagRecord, now = Date.now()): boolean {
  if (record.tag || record.ignored || (record.snoozedUntil ?? 0) > now) return false;
  const visits = recentVisits(record.visits, now);
  return visits.length >= DOMAIN_VISIT_THRESHOLD && new Set(visits.map(dayKey)).size >= DOMAIN_VISIT_DAYS;
}

export function getDomainReminder(state: AppState, windowId: number | null, now = Date.now()): string | null {
  if (state.domainTagging?.enabled === false || windowId === null) return null;
  const visibleHosts = new Set(Object.values(state.tabs)
    .filter(tab => tab.windowId === windowId && !tab.manualTag).map(tab => getTagHost(tab.url)));
  return Object.entries(state.domainTagging?.hosts ?? {})
    .filter(([host, record]) => visibleHosts.has(host) && eligibleDomain(record, now))
    .sort((a, b) => b[1].lastVisitedAt - a[1].lastVisitedAt)[0]?.[0] ?? null;
}

/** Shared by the background and the local demo runtime; no browser APIs or network. */
export function setDomainTag(state: AppState, host: string, tag: TagBadge | null, now = Date.now()): boolean {
  if (!isTagHost(host) || (tag && (!tag.label.trim() || tag.label.trim().length > 80))) return false;
  state.domainTagging ??= { enabled: true, hosts: {} };
  const record = state.domainTagging.hosts[host] ?? { visits: [], lastVisitedAt: 0 };
  record.tag = tag ? { label: tag.label.trim(), tone: tag.tone } : undefined;
  record.ignored = false;
  record.snoozedUntil = tag ? undefined : now + DOMAIN_VISIT_WINDOW_MS;
  record.visits = [];
  state.domainTagging.hosts[host] = record;
  refreshDomainTags(state);
  return true;
}

export function respondToDomainReminder(state: AppState, host: string, action: 'snooze' | 'ignore' | 'restore', now = Date.now()): boolean {
  if (!isTagHost(host) || !['snooze', 'ignore', 'restore'].includes(action)) return false;
  state.domainTagging ??= { enabled: true, hosts: {} };
  const record = state.domainTagging.hosts[host] ?? { visits: [], lastVisitedAt: 0 };
  record.ignored = action === 'ignore';
  record.snoozedUntil = action === 'snooze' ? now + DOMAIN_VISIT_WINDOW_MS : undefined;
  if (action !== 'snooze') record.visits = [];
  state.domainTagging.hosts[host] = record;
  return true;
}
