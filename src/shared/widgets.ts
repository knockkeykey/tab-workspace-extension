import type {
  PanelItemRef,
  PanelWidget,
  PomodoroConfig,
  PomodoroPhase,
  PomodoroRuntime,
  PomodoroWidget,
  QuickLinkItem,
  QuickLinksConfig,
  QuickLinksWidget,
  WidgetType,
  Workspace,
  WorkspaceColorId,
} from './types';
import { getDomainLabel } from './url';

export interface WidgetCatalogEntry {
  type: WidgetType;
  label: string;
  description: string;
  defaultName: string;
  defaultColor: WorkspaceColorId;
}

export const WIDGET_CATALOG: WidgetCatalogEntry[] = [
  {
    type: 'pomodoro',
    label: '番茄时钟',
    description: '专注与休息倒计时，支持后台提醒',
    defaultName: '番茄时钟',
    defaultColor: 'red',
  },
  {
    type: 'quickLinks',
    label: '常用链接',
    description: '图标网格展示常用网址，支持自定义显示行数',
    defaultName: '常用链接',
    defaultColor: 'blue',
  },
];

export const POMODORO_PHASE_LABELS: Record<PomodoroPhase, string> = {
  focus: '专注',
  shortBreak: '短休',
  longBreak: '长休',
};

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

export function clampMinutes(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function createDefaultPomodoroConfig(): PomodoroConfig {
  return {
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longBreakInterval: 4,
    soundEnabled: true,
    autoStartNext: false,
  };
}

export function sanitizePomodoroConfig(raw?: Partial<PomodoroConfig>): PomodoroConfig {
  const base = createDefaultPomodoroConfig();
  return {
    focusMinutes: clampMinutes(raw?.focusMinutes, base.focusMinutes, 1, 180),
    shortBreakMinutes: clampMinutes(raw?.shortBreakMinutes, base.shortBreakMinutes, 1, 60),
    longBreakMinutes: clampMinutes(raw?.longBreakMinutes, base.longBreakMinutes, 1, 90),
    longBreakInterval: clampMinutes(raw?.longBreakInterval, base.longBreakInterval, 2, 12),
    soundEnabled: typeof raw?.soundEnabled === 'boolean' ? raw.soundEnabled : base.soundEnabled,
    autoStartNext:
      typeof raw?.autoStartNext === 'boolean' ? raw.autoStartNext : base.autoStartNext,
  };
}

export function getPhaseDurationMs(config: PomodoroConfig, phase: PomodoroPhase): number {
  if (phase === 'focus') return config.focusMinutes * 60_000;
  if (phase === 'shortBreak') return config.shortBreakMinutes * 60_000;
  return config.longBreakMinutes * 60_000;
}

export function createDefaultPomodoroRuntime(
  config: PomodoroConfig,
  now = Date.now()
): PomodoroRuntime {
  return {
    phase: 'focus',
    status: 'idle',
    remainingMs: getPhaseDurationMs(config, 'focus'),
    endAt: null,
    completedToday: 0,
    completedDate: getLocalDateKey(now),
    cycleCount: 0,
  };
}

export function normalizeTodayCount(runtime: PomodoroRuntime, now = Date.now()): PomodoroRuntime {
  const today = getLocalDateKey(now);
  if (runtime.completedDate === today) return runtime;
  return {
    ...runtime,
    completedToday: 0,
    completedDate: today,
    cycleCount: 0,
  };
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

  if (raw.type !== 'pomodoro') {
    return null;
  }
  const config = sanitizePomodoroConfig(raw.config);
  const defaultRuntime = createDefaultPomodoroRuntime(config, now);
  const rawRuntime = raw.runtime as Partial<PomodoroRuntime> | undefined;
  const phase: PomodoroPhase =
    rawRuntime?.phase === 'shortBreak' || rawRuntime?.phase === 'longBreak'
      ? rawRuntime.phase
      : 'focus';

  let runtime: PomodoroRuntime = normalizeTodayCount(
    {
      phase,
      status:
        rawRuntime?.status === 'running' || rawRuntime?.status === 'paused'
          ? rawRuntime.status
          : 'idle',
      remainingMs:
        typeof rawRuntime?.remainingMs === 'number' && Number.isFinite(rawRuntime.remainingMs)
          ? Math.max(0, rawRuntime.remainingMs)
          : getPhaseDurationMs(config, phase),
      endAt:
        typeof rawRuntime?.endAt === 'number' && Number.isFinite(rawRuntime.endAt)
          ? rawRuntime.endAt
          : null,
      completedToday:
        typeof rawRuntime?.completedToday === 'number' && rawRuntime.completedToday >= 0
          ? Math.floor(rawRuntime.completedToday)
          : defaultRuntime.completedToday,
      completedDate:
        typeof rawRuntime?.completedDate === 'string' && rawRuntime.completedDate
          ? rawRuntime.completedDate
          : defaultRuntime.completedDate,
      cycleCount:
        typeof rawRuntime?.cycleCount === 'number' && rawRuntime.cycleCount >= 0
          ? Math.floor(rawRuntime.cycleCount)
          : 0,
    },
    now
  );

  if (options?.resetRunning || (runtime.status === 'running' && !runtime.endAt)) {
    runtime = {
      ...runtime,
      status: 'idle',
      endAt: null,
      remainingMs: getPhaseDurationMs(config, runtime.phase),
    };
  }

  const widget: PomodoroWidget = {
    id: raw.id,
    type: 'pomodoro',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '番茄时钟',
    color: raw.color ?? 'red',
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
