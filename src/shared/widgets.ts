import type {
  PanelItemRef,
  PanelWidget,
  QuickLinkItem,
  QuickLinksConfig,
  QuickLinksWidget,
  SedentaryConfig,
  SedentaryDailyStat,
  SedentaryRuntime,
  SedentaryStatus,
  SedentaryWidget,
  WidgetType,
  Workspace,
  WorkspaceColorId,
} from './types';
import { getDomainLabel } from './url';

export const SEDENTARY_PRESET_MINUTES = [30, 45, 60] as const;
export const SEDENTARY_MIN_VALID_SIT_MS = 60_000; // 1 min anti-accidental-click threshold
export const SEDENTARY_FOLLOWUP_INTERVAL_MS = 10 * 60_000; // 10 min follow-up interval
export const SEDENTARY_MAX_OVERDUE_ALERTS = 3; // 1 initial + 2 follow-ups
export const SEDENTARY_AUTO_STOP_OVERDUE_MS = 3 * 60 * 60_000; // 3 hours overdue auto-stop
export const SEDENTARY_STATS_RETENTION_DAYS = 14;

export interface WidgetCatalogEntry {
  type: WidgetType;
  label: string;
  description: string;
  defaultName: string;
  defaultColor: WorkspaceColorId;
}

export const WIDGET_CATALOG: WidgetCatalogEntry[] = [
  {
    type: 'sedentary',
    label: '久坐提醒',
    description: '定时起身倒计时提醒，记录每日起身与连续久坐统计',
    defaultName: '久坐提醒',
    defaultColor: 'green',
  },
  {
    type: 'quickLinks',
    label: '常用链接',
    description: '图标网格展示常用网址，支持自定义显示行数',
    defaultName: '常用链接',
    defaultColor: 'blue',
  },
];

export function getWidgetCatalogEntry(type: WidgetType): WidgetCatalogEntry {
  return WIDGET_CATALOG.find((item) => item.type === type) ?? WIDGET_CATALOG[0];
}

export function getLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getRecentDateKeys(days: number, now = Date.now()): string[] {
  const result: string[] = [];
  const base = new Date(now);
  base.setHours(12, 0, 0, 0);
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(base.getTime() - i * 24 * 60 * 60_000);
    result.push(getLocalDateKey(d.getTime()));
  }
  return result;
}

export function clampMinutes(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function createDefaultSedentaryConfig(): SedentaryConfig {
  return {
    intervalMinutes: 45,
    soundEnabled: false,
  };
}

export function sanitizeSedentaryConfig(raw?: Partial<SedentaryConfig>): SedentaryConfig {
  const base = createDefaultSedentaryConfig();
  return {
    intervalMinutes: clampMinutes(raw?.intervalMinutes, base.intervalMinutes, 1, 180),
    soundEnabled: typeof raw?.soundEnabled === 'boolean' ? raw.soundEnabled : base.soundEnabled,
  };
}

export function getSedentaryIntervalMs(config: SedentaryConfig): number {
  return config.intervalMinutes * 60_000;
}

export function createDefaultSedentaryRuntime(): SedentaryRuntime {
  return {
    status: 'idle',
    startedAt: null,
    dueAt: null,
    startedDate: null,
    overdueAlertCount: 0,
    nextReminderAt: null,
    dailyStats: [],
  };
}

export function sanitizeSedentaryDailyStats(
  raw: unknown,
  now = Date.now()
): SedentaryDailyStat[] {
  if (!Array.isArray(raw)) return [];
  const allowedDates = new Set(getRecentDateKeys(SEDENTARY_STATS_RETENTION_DAYS, now));
  const map = new Map<string, SedentaryDailyStat>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<SedentaryDailyStat>;
    if (typeof rec.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) continue;
    if (!allowedDates.has(rec.date)) continue;
    const standUps =
      typeof rec.standUps === 'number' && Number.isFinite(rec.standUps) && rec.standUps >= 0
        ? Math.floor(rec.standUps)
        : 0;
    const longestSitMs =
      typeof rec.longestSitMs === 'number' && Number.isFinite(rec.longestSitMs) && rec.longestSitMs >= 0
        ? Math.floor(rec.longestSitMs)
        : 0;
    const prev = map.get(rec.date);
    if (prev) {
      prev.standUps = Math.max(prev.standUps, standUps);
      prev.longestSitMs = Math.max(prev.longestSitMs, longestSitMs);
    } else {
      map.set(rec.date, { date: rec.date, standUps, longestSitMs });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function recordSedentaryStandUp(
  dailyStats: SedentaryDailyStat[],
  satMs: number,
  now = Date.now()
): { dailyStats: SedentaryDailyStat[]; counted: boolean } {
  const sanitized = sanitizeSedentaryDailyStats(dailyStats, now);
  if (satMs < SEDENTARY_MIN_VALID_SIT_MS) {
    return { dailyStats: sanitized, counted: false };
  }
  const today = getLocalDateKey(now);
  const next = sanitized.map((item) => ({ ...item }));
  const existing = next.find((item) => item.date === today);
  if (existing) {
    existing.standUps += 1;
    existing.longestSitMs = Math.max(existing.longestSitMs, Math.floor(satMs));
  } else {
    next.push({
      date: today,
      standUps: 1,
      longestSitMs: Math.floor(satMs),
    });
    next.sort((a, b) => a.date.localeCompare(b.date));
  }
  return { dailyStats: next, counted: true };
}

export function getTodaySedentaryStat(
  runtime: SedentaryRuntime,
  now = Date.now()
): SedentaryDailyStat {
  const today = getLocalDateKey(now);
  const found = runtime.dailyStats.find((item) => item.date === today);
  return found ?? { date: today, standUps: 0, longestSitMs: 0 };
}

export function isSedentarySessionStale(runtime: SedentaryRuntime, now = Date.now()): boolean {
  if (runtime.status === 'idle') return false;
  const today = getLocalDateKey(now);
  if (!runtime.startedAt || !runtime.dueAt) return true;
  if (runtime.startedDate && runtime.startedDate !== today) return true;
  if (!runtime.startedDate && getLocalDateKey(runtime.startedAt) !== today) return true;
  if (now - runtime.dueAt > SEDENTARY_AUTO_STOP_OVERDUE_MS) return true;
  return false;
}

export function formatDurationShort(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000));
  if (totalMinutes < 60) {
    return `${totalMinutes} 分钟`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours} 小时 ${mins} 分` : `${hours} 小时`;
}

export function createDefaultQuickLinksConfig(): QuickLinksConfig {
  return {
    visibleRows: 2,
    showLabels: true,
  };
}

export function sanitizeQuickLinksConfig(raw?: Partial<QuickLinksConfig>): QuickLinksConfig {
  const base = createDefaultQuickLinksConfig();
  return {
    visibleRows: clampMinutes(raw?.visibleRows, base.visibleRows, 1, 6),
    showLabels: typeof raw?.showLabels === 'boolean' ? raw.showLabels : base.showLabels,
  };
}

export function normalizeQuickLinkUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function deriveQuickLinkTitle(url: string, title?: string): string {
  const trimmed = title?.trim();
  if (trimmed) return trimmed;
  const domain = getDomainLabel(url);
  if (domain) {
    const firstSegment = domain.split('.')[0];
    return firstSegment || domain;
  }
  return url;
}

export function sanitizeQuickLinkItem(
  raw: Partial<QuickLinkItem>,
  fallbackId?: string
): QuickLinkItem | null {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string') return null;
  const normalizedUrl = normalizeQuickLinkUrl(raw.url);
  if (!normalizedUrl) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId;
  if (!id) return null;
  const favIconUrl =
    typeof raw.favIconUrl === 'string' && raw.favIconUrl.trim()
      ? raw.favIconUrl.trim()
      : undefined;
  const customIcon =
    typeof raw.customIcon === 'string' && raw.customIcon.trim()
      ? raw.customIcon.trim()
      : undefined;
  return {
    id,
    title: deriveQuickLinkTitle(normalizedUrl, raw.title),
    url: normalizedUrl,
    favIconUrl,
    customIcon,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
  };
}

export function sanitizeWidget(
  raw: Partial<PanelWidget>,
  options?: { resetRunning?: boolean }
): PanelWidget | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') {
    return null;
  }
  const now = Date.now();

  if (raw.type === 'quickLinks') {
    const qlRaw = raw as Partial<QuickLinksWidget>;
    const config = sanitizeQuickLinksConfig(qlRaw.config);
    const links: QuickLinkItem[] = [];
    const seenIds = new Set<string>();
    if (Array.isArray(qlRaw.links)) {
      qlRaw.links.forEach((item, idx) => {
        const sanitized = sanitizeQuickLinkItem(item, `ql_${now}_${idx}`);
        if (sanitized && !seenIds.has(sanitized.id)) {
          seenIds.add(sanitized.id);
          links.push(sanitized);
        }
      });
    }
    const widget: QuickLinksWidget = {
      id: raw.id,
      type: 'quickLinks',
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '常用链接',
      color: raw.color ?? 'blue',
      config,
      links,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    };
    return widget;
  }

  const rawType = (raw as { type?: string }).type;
  if (rawType === 'pomodoro') {
    const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
    const migratedName =
      !rawName || rawName === '番茄时钟' || rawName === '番茄钟' ? '久坐提醒' : rawName;
    const migratedColor: WorkspaceColorId =
      raw.color && raw.color !== 'red' ? raw.color : 'green';
    const widget: SedentaryWidget = {
      id: raw.id,
      type: 'sedentary',
      name: migratedName,
      color: migratedColor,
      config: createDefaultSedentaryConfig(),
      runtime: createDefaultSedentaryRuntime(),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
      updatedAt: now,
    };
    return widget;
  }

  if (rawType !== 'sedentary') {
    return null;
  }

  const config = sanitizeSedentaryConfig((raw as Partial<SedentaryWidget>).config);
  const rawRuntime = (raw as Partial<SedentaryWidget>).runtime as
    | Partial<SedentaryRuntime>
    | undefined;
  const status: SedentaryStatus =
    rawRuntime?.status === 'running' || rawRuntime?.status === 'overdue'
      ? rawRuntime.status
      : 'idle';

  let runtime: SedentaryRuntime = {
    status,
    startedAt:
      typeof rawRuntime?.startedAt === 'number' && Number.isFinite(rawRuntime.startedAt)
        ? rawRuntime.startedAt
        : null,
    dueAt:
      typeof rawRuntime?.dueAt === 'number' && Number.isFinite(rawRuntime.dueAt)
        ? rawRuntime.dueAt
        : null,
    startedDate:
      typeof rawRuntime?.startedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawRuntime.startedDate)
        ? rawRuntime.startedDate
        : null,
    overdueAlertCount:
      typeof rawRuntime?.overdueAlertCount === 'number' && rawRuntime.overdueAlertCount >= 0
        ? Math.min(SEDENTARY_MAX_OVERDUE_ALERTS, Math.floor(rawRuntime.overdueAlertCount))
        : 0,
    nextReminderAt:
      typeof rawRuntime?.nextReminderAt === 'number' && Number.isFinite(rawRuntime.nextReminderAt)
        ? rawRuntime.nextReminderAt
        : null,
    dailyStats: sanitizeSedentaryDailyStats(rawRuntime?.dailyStats, now),
  };

  if (options?.resetRunning || isSedentarySessionStale(runtime, now)) {
    runtime = {
      ...runtime,
      status: 'idle',
      startedAt: null,
      dueAt: null,
      startedDate: null,
      overdueAlertCount: 0,
      nextReminderAt: null,
    };
  }

  const widget: SedentaryWidget = {
    id: raw.id,
    type: 'sedentary',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '久坐提醒',
    color: raw.color ?? 'green',
    config,
    runtime,
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  };
  return widget;
}

export function normalizePanelOrder(
  order: PanelItemRef[] | undefined,
  workspaces: Workspace[],
  widgets: PanelWidget[]
): PanelItemRef[] {
  const wsIds = new Set(workspaces.map((w) => w.id));
  const widgetIds = new Set(widgets.map((w) => w.id));
  const seen = new Set<string>();
  const result: PanelItemRef[] = [];

  if (Array.isArray(order)) {
    for (const ref of order) {
      if (!ref || typeof ref !== 'object' || typeof ref.id !== 'string') continue;
      if (ref.kind === 'workspace' && wsIds.has(ref.id)) {
        const key = `workspace:${ref.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push({ kind: 'workspace', id: ref.id });
        }
      } else if (ref.kind === 'widget' && widgetIds.has(ref.id)) {
        const key = `widget:${ref.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push({ kind: 'widget', id: ref.id });
        }
      } else if (ref.kind === 'ungrouped' && ref.id === 'ungrouped' && !seen.has('ungrouped')) {
        seen.add('ungrouped');
        result.push({ kind: 'ungrouped', id: 'ungrouped' });
      }
    }
  }

  for (const w of widgets) {
    const key = `widget:${w.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ kind: 'widget', id: w.id });
    }
  }

  for (const ws of workspaces) {
    const key = `workspace:${ws.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push({ kind: 'workspace', id: ws.id });
    }
  }

  // Keep the slot even while empty. Old layouts retain their previous bottom position.
  if (!seen.has('ungrouped')) result.push({ kind: 'ungrouped', id: 'ungrouped' });
  return result;
}

export function isSamePanelItem(a: PanelItemRef | null, b: PanelItemRef | null): boolean {
  return Boolean(a && b && a.kind === b.kind && a.id === b.id);
}

export function formatCountdownMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
