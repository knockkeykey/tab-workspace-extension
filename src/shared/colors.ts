import type { WorkspaceColorId } from './types';

export interface WorkspaceColorSpec {
  id: WorkspaceColorId;
  label: string;
  chromeColor: chrome.tabGroups.ColorEnum;
  hex: string;
}

export const WORKSPACE_COLORS: WorkspaceColorSpec[] = [
  { id: 'blue', label: '海蓝', chromeColor: 'blue', hex: '#007AFF' },
  { id: 'indigo', label: '靛青', chromeColor: 'purple', hex: '#5856D6' },
  { id: 'purple', label: '薰衣草', chromeColor: 'purple', hex: '#AF52DE' },
  { id: 'pink', label: '樱粉', chromeColor: 'pink', hex: '#FF2D55' },
  { id: 'red', label: '珊瑚红', chromeColor: 'red', hex: '#FF3B30' },
  { id: 'orange', label: '琥珀橙', chromeColor: 'orange', hex: '#FF9500' },
  { id: 'teal', label: '青碧', chromeColor: 'cyan', hex: '#30B0C7' },
  { id: 'green', label: '松绿', chromeColor: 'green', hex: '#34C759' },
];

export const COLOR_ORDER: WorkspaceColorId[] = WORKSPACE_COLORS.map((c) => c.id);

export function getColorSpec(id: WorkspaceColorId): WorkspaceColorSpec {
  return WORKSPACE_COLORS.find((c) => c.id === id) ?? WORKSPACE_COLORS[0];
}

export function chromeColorToWorkspaceColor(
  chromeColor: chrome.tabGroups.ColorEnum
): WorkspaceColorId {
  switch (chromeColor) {
    case 'blue':
      return 'blue';
    case 'purple':
      return 'purple';
    case 'pink':
      return 'pink';
    case 'red':
      return 'red';
    case 'orange':
    case 'yellow':
      return 'orange';
    case 'cyan':
      return 'teal';
    case 'green':
      return 'green';
    case 'grey':
    default:
      return 'indigo';
  }
}

export function pickNextWorkspaceColor(usedColors: WorkspaceColorId[]): WorkspaceColorId {
  const counts = new Map<WorkspaceColorId, number>();
  for (const id of COLOR_ORDER) counts.set(id, 0);
  for (const c of usedColors) counts.set(c, (counts.get(c) ?? 0) + 1);

  let best: WorkspaceColorId = COLOR_ORDER[0];
  let minCount = Infinity;
  for (const id of COLOR_ORDER) {
    const count = counts.get(id) ?? 0;
    if (count < minCount) {
      minCount = count;
      best = id;
    }
  }
  return best;
}
