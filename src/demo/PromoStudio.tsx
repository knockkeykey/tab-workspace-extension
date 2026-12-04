import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { capturePromoPng } from './promoExport';
import {
  Download,
  Eye,
  EyeOff,
  GripHorizontal,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  MousePointer2,
  PenTool,
  RotateCcw,
} from 'lucide-react';
import { App as SidePanelApp } from '../sidepanel/App';
import { createDemoState, type PromoSceneId } from './demoData';
import { DEMO_ICONS } from './demoIcons';

export type PromoCanvasSize = '440x280' | '1280x800' | '1400x560';
const PROMO_DIMENSIONS = { '440x280': [440, 280], '1280x800': [1280, 800], '1400x560': [1400, 560] } as const;
const COMPACT_HEADLINES: Record<PromoSceneId, [string, string]> = {
  'tree-tags': ['标签成树', '工作有序'],
  'browser-groups': ['分组同步', '一目了然'],
  'workspace-actions': ['快捷操作', '轻松归档'],
  widgets: ['常用工具', '触手可及'],
  'todos-themes': ['工作待办', '尽在掌握'],
  'quick-drop': ['轻松一拖', '即刻归位'],
};
export type PromoBgStyle = 'paper' | 'aurora' | 'slate' | 'mint';

interface DoodleNote {
  id: string;
  text: string;
  sub?: string;
  x: number;
  y: number;
  width: number;
  rotate?: number;
  align: 'left' | 'right';
  /** CSS selector inside the promo canvas to auto-anchor the arrow tip */
  targetSelector: string;
  targetEdge: 'left' | 'right' | 'top' | 'bottom' | 'center';
  targetOffset?: [number, number];
  fallbackTip: [number, number];
  /** Optional second target for a forked 2-arrow line */
  secondaryTargetSelector?: string;
  secondaryTargetEdge?: 'left' | 'right' | 'top' | 'bottom';
  secondaryTargetOffset?: [number, number];
  curveSign?: 1 | -1;
  accent?: 'orange' | 'blue' | 'purple' | 'teal';
}

interface PromoSceneConfig {
  id: PromoSceneId;
  order: string;
  label: string;
  defaultBg: PromoBgStyle;
  notes: DoodleNote[];
}

const PROMO_SCENES: PromoSceneConfig[] = [
  {
    id: 'tree-tags',
    order: '01',
    label: '01 树形与标签',
    defaultBg: 'paper',
    notes: [
      {
        id: 'c1_tree',
        text: '父子页面自动成树',
        x: 78,
        y: 162,
        width: 356,
        rotate: -2,
        align: 'right',
        targetSelector: '#tab-row-1002',
        targetEdge: 'left',
        targetOffset: [10, 0],
        fallbackTip: [548, 240],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c1_divider',
        text: '分隔线清晰分段',
        sub: '同一工作区内按阶段或模块清爽隔开',
        x: 78,
        y: 332,
        width: 356,
        rotate: -1,
        align: 'right',
        targetSelector: '.tree-divider-label',
        targetEdge: 'left',
        targetOffset: [-8, 0],
        fallbackTip: [660, 336],
        curveSign: 1,
        accent: 'teal',
      },
      {
        id: 'c1_tags',
        text: '自动/手动打标签',
        x: 960,
        y: 164,
        width: 360,
        rotate: 2,
        align: 'left',
        targetSelector: '#tab-row-1001 .tag-pill',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [868, 206],
        curveSign: -1,
        accent: 'blue',
      },
    ],
  },
  {
    id: 'browser-groups',
    order: '02',
    label: '02 分组与工作区',
    defaultBg: 'aurora',
    notes: [
      {
        id: 'c2_chrome',
        text: '分组同步工作区',
        x: 24,
        y: 86,
        width: 288,
        rotate: -2,
        align: 'right',
        targetSelector: '.mock-tab-group.is-blue .mock-group-pill',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [414, 38],
        curveSign: -1,
        accent: 'blue',
      },
      {
        id: 'c2_smart',
        text: '一键整理标签页',
        x: 1086,
        y: 358,
        width: 288,
        rotate: -2,
        align: 'left',
        targetSelector: '#ungrouped-card button[aria-label="智能整理未分组标签"]',
        targetEdge: 'center',
        fallbackTip: [1028, 396],
        curveSign: 1,
        accent: 'orange',
      },
    ],
  },
  {
    id: 'workspace-actions',
    order: '03',
    label: '03 快捷操作与归档',
    defaultBg: 'paper',
    notes: [
      {
        id: 'c3_opt',
        text: '按住 Shift / Alt 关整棵子树',
        x: 72,
        y: 214,
        width: 364,
        rotate: -2,
        align: 'right',
        targetSelector: '#tab-row-1002',
        targetEdge: 'left',
        targetOffset: [6, 0],
        fallbackTip: [548, 240],
        curveSign: -1,
        accent: 'teal',
      },
      {
        id: 'c3_head',
        text: '在工作区内新建标签页',
        x: 944,
        y: 66,
        width: 400,
        rotate: 1,
        align: 'left',
        targetSelector: '#ws-card-ws_dev button[title="在工作区中新建标签页"]',
        targetEdge: 'center',
        fallbackTip: [840, 124],
        curveSign: -1,
        accent: 'blue',
      },
      {
        id: 'c3_row',
        text: '单行 4 个高频操作',
        sub: '1. 新建同级标签页\n2. 复制副本\n3. 手动打标签\n4. 关闭标签',
        x: 960,
        y: 196,
        width: 360,
        rotate: -1,
        align: 'left',
        targetSelector: '#tab-row-1001 .tab-hover-actions',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [870, 208],
        curveSign: 1,
        accent: 'orange',
      },
      {
        id: 'c3_menu',
        text: '工作区管理',
        sub: '1. 换色\n2. 添加分隔线\n3. 一键归档',
        x: 960,
        y: 392,
        width: 360,
        rotate: 2,
        align: 'left',
        targetSelector: '#ws-card-ws_ai .popover-menu',
        targetEdge: 'right',
        targetOffset: [6, 12],
        fallbackTip: [870, 412],
        curveSign: 1,
        accent: 'purple',
      },
    ],
  },
  {
    id: 'widgets',
    order: '04',
    label: '04 效率小组件',
    defaultBg: 'mint',
    notes: [
      {
        id: 'c4_create',
        text: '添加工作区 / 小组件',
        x: 960,
        y: 28,
        width: 360,
        rotate: -1,
        align: 'left',
        targetSelector: 'button[title="新建工作区或小组件"]',
        targetEdge: 'center',
        fallbackTip: [812, 77],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c4_grid',
        text: '高频网站一键直达',
        x: 78,
        y: 174,
        width: 356,
        rotate: -2,
        align: 'right',
        targetSelector: '.ql-grid',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [534, 210],
        curveSign: -1,
        accent: 'teal',
      },
      {
        id: 'c4_sedentary',
        text: '久坐倒计时',
        x: 78,
        y: 382,
        width: 356,
        rotate: -1,
        align: 'right',
        targetSelector: '.sedentary-time',
        targetEdge: 'left',
        targetOffset: [-8, 0],
        fallbackTip: [544, 418],
        curveSign: 1,
        accent: 'teal',
      },
      {
        id: 'c4_today',
        text: '提前起身也能一键重计',
        x: 960,
        y: 384,
        width: 360,
        rotate: -2,
        align: 'left',
        targetSelector: '.sedentary-primary-btn',
        targetEdge: 'right',
        targetOffset: [6, 0],
        fallbackTip: [868, 414],
        curveSign: 1,
        accent: 'purple',
      },
    ],
  },
  {
    id: 'todos-themes',
    order: '05',
    label: '05 工作区待办与双主题',
    defaultBg: 'slate',
    notes: [
      {
        id: 'c5_due',
        text: '工作区专属待办',
        sub: '',
        x: 24,
        y: 354,
        width: 292,
        rotate: -2,
        align: 'right',
        targetSelector: '.center-todo-frame[data-theme="light"] .todo-item',
        targetEdge: 'left',
        targetOffset: [-6, 0],
        fallbackTip: [376, 368],
        curveSign: -1,
        accent: 'orange',
      },
      {
        id: 'c5_quick',
        text: '快捷倒计时',
        sub: '',
        x: 24,
        y: 472,
        width: 292,
        rotate: 1,
        align: 'right',
        targetSelector: '.center-todo-frame[data-theme="light"] .todo-quick-times .time-chip',
        targetEdge: 'bottom',
        targetOffset: [0, 4],
        fallbackTip: [376, 488],
        curveSign: 1,
        accent: 'blue',
      },
      {
        id: 'c5_local',
        text: '工作区专属待办月历',
        sub: '左链接树，右待办月历',
        x: 1086,
        y: 62,
        width: 288,
        rotate: 2,
        align: 'left',
        targetSelector: '.center-todo-frame[data-theme="dark"] .ws-segmented button:nth-child(2)',
        targetEdge: 'center',
        fallbackTip: [928, 64],
        curveSign: -1,
        accent: 'teal',
      },
    ],
  },
  {
    id: 'quick-drop',
    order: '06',
    label: '06 快速拖入工作区',
    defaultBg: 'paper',
    notes: [
      {
        id: 'c6_drag',
        text: '拖出原区域，展开快捷栏',
        x: 34, y: 244, width: 320, rotate: -2, align: 'right',
        targetSelector: '#tab-row-1005', targetEdge: 'left',
        targetOffset: [-4, 0], fallbackTip: [456, 320],
        curveSign: -1, accent: 'orange',
      },
      {
        id: 'c6_current',
        text: '当前工作区自动避让',
        x: 1050, y: 58, width: 316, rotate: -1, align: 'left',
        targetSelector: '.quick-drop-chip.is-current', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 146],
        curveSign: 1, accent: 'teal',
      },
      {
        id: 'c6_target',
        text: '对准目标，松手即归位',
        x: 1050, y: 210, width: 316, rotate: 2, align: 'left',
        targetSelector: '.quick-drop-chip[data-ws-color="purple"]', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 178],
        curveSign: -1, accent: 'purple',
      },
      {
        id: 'c6_more',
        text: '拖入即可新建工作区',
        x: 1050, y: 380, width: 316, rotate: -2, align: 'left',
        targetSelector: '.quick-drop-chip.is-new', targetEdge: 'right',
        targetOffset: [5, 0], fallbackTip: [954, 290],
        curveSign: 1, accent: 'blue',
      },
    ],
  },
];

const ACCENT_COLORS: Record<NonNullable<DoodleNote['accent']>, { light: string; dark: string }> = {
  orange: { light: '#ea580c', dark: '#fb923c' },
  blue: { light: '#2563eb', dark: '#60a5fa' },
  purple: { light: '#7c3aed', dark: '#c084fc' },
  teal: { light: '#0d9488', dark: '#2dd4bf' },
};

function renderPromoText(text: string) {
  return text.split(/([0-9][0-9.:]*|&)/g).map((part, index) =>
    index % 2 ? <span key={index} className="promo-standard-glyph">{part}</span> : part
  );
}

function computeArrowPath(
  noteX: number,
  noteY: number,
  noteWidth: number,
  align: 'left' | 'right',
  tip: [number, number],
  curveSign: 1 | -1 = -1,
  isTopBannerNote = false
): { d: string; angleDeg: number } {
  const [tx, ty] = tip;
  let sx: number;
  let sy: number;

  if (isTopBannerNote) {
    sx = noteX + 112;
    sy = noteY + 34;
  } else if (align === 'right') {
    sx = noteX + noteWidth + 8;
    sy = noteY + 20;
  } else {
    sx = noteX - 8;
    sy = noteY + 20;
  }

  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(28, Math.max(10, dist * 0.16)) * curveSign;
  const nx = -dy / dist;
  const ny = dx / dist;
  const cx = (sx + tx) / 2 + nx * bend;
  const cy = (sy + ty) / 2 + ny * bend;

  const angleDeg = (Math.atan2(ty - cy, tx - cx) * 180) / Math.PI;
  const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(
    1
  )} ${ty.toFixed(1)}`;
  return { d, angleDeg };
}

function renderArrowHead(
  tipX: number, tipY: number, angleDeg: number, color: string,
  len = 12, strokeWidth = 2.6
) {
  const rad = (angleDeg * Math.PI) / 180;
  const spread = 0.46;
  const x1 = tipX - len * Math.cos(rad - spread);
  const y1 = tipY - len * Math.sin(rad - spread);
  const x2 = tipX - len * Math.cos(rad + spread);
  const y2 = tipY - len * Math.sin(rad + spread);
  return (
    <path
      d={`M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`}
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

interface PromoStudioProps {
  chromeHidden: boolean;
  onToggleChromeHidden: () => void;
}

export const PromoStudio: React.FC<PromoStudioProps> = ({
  chromeHidden,
  onToggleChromeHidden,
}) => {
  const initialScene: PromoSceneId = useMemo(() => {
    const param = new URLSearchParams(window.location.search).get('scene') as PromoSceneId | null;
    if (param && PROMO_SCENES.some((s) => s.id === param)) return param;
    return 'tree-tags';
  }, []);

  const [sceneId, setSceneId] = useState<PromoSceneId>(initialScene);
  const [canvasSize, setCanvasSize] = useState<PromoCanvasSize>('1280x800');
  const [exportScale, setExportScale] = useState<1 | 2>(1);
  const [bgStyle, setBgStyle] = useState<PromoBgStyle>('paper');
  const [showDoodles, setShowDoodles] = useState(true);
  const [panelTheme, setPanelTheme] = useState<'light' | 'dark'>('light');
  const [exporting, setExporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  // Auto-measured DOM anchor tips in 1400x560 canvas coordinates
  const [autoTips, setAutoTips] = useState<Record<string, [number, number]>>({});
  const [autoSecondaryTips, setAutoSecondaryTips] = useState<Record<string, [number, number]>>({});
  // Scene 2 direct color-coded bridges from top Chrome tab groups -> right TabSpace workspaces
  const [syncBridges, setSyncBridges] = useState<
    Array<{ id: string; color: string; label: string; from: [number, number]; to: [number, number] }>
  >([]);
  // User manual overrides (text, note position, arrow tip)
  const [noteOverrides, setNoteOverrides] = useState<Record<string, { text?: string; sub?: string }>>(
    {}
  );
  const [posOverrides, setPosOverrides] = useState<Record<string, { x: number; y: number }>>({});
  const [tipOverrides, setTipOverrides] = useState<Record<string, [number, number]>>({});

  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(0.8);

  const scene = useMemo(() => {
    const selected = PROMO_SCENES.find((s) => s.id === sceneId) ?? PROMO_SCENES[0];
    if (canvasSize !== '1280x800') return selected;
    return {
      ...selected,
      notes: selected.notes.map((note, index) => {
        if (sceneId === 'todos-themes') {
          return { ...note, x: note.align === 'right' ? 24 : 1046, y: note.y + 120, width: note.align === 'right' ? 200 : 210 };
        }
        if (sceneId === 'browser-groups') {
          return { ...note, x: note.align === 'right' ? 24 : 1070, y: index === 0 ? 190 : 510, width: 186 };
        }
        if (sceneId === 'quick-drop') {
          return { ...note, x: index === 0 ? 24 : 980, y: [300, 130, 320, 550][index], width: 276 };
        }
        return { ...note, x: note.align === 'right' ? 24 : 930, y: note.y + 120, width: 326 };
      }),
    };
  }, [sceneId, canvasSize]);

  const [canvasW, canvasH] = PROMO_DIMENSIONS[canvasSize];
  const exportDimensions = `${canvasW * exportScale}×${canvasH * exportScale}`;
  const exportSuffix = exportScale === 2 ? '@2x' : '';
  const compact = canvasSize === '440x280';

  const handleSelectScene = (id: PromoSceneId) => {
    setSceneId(id);
    const target = PROMO_SCENES.find((s) => s.id === id);
    if (target) {
      setBgStyle(target.defaultBg);
    }
  };

  useEffect(() => {
    const updateScale = () => {
      const wrap = stageWrapRef.current;
      if (!wrap) return;
      const availW = Math.max(320, wrap.clientWidth - 40);
      const availH = Math.max(240, wrap.clientHeight - 40);
      const scale = Math.min(1, availW / canvasW, availH / canvasH);
      setPreviewScale(scale);
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [canvasW, canvasH, chromeHidden]);

  const primaryState = useMemo(() => {
    const state = createDemoState(sceneId, panelTheme);
    if (!compact || sceneId !== 'tree-tags') return state;
    const workspace = state.workspaces.find((item) => item.id === 'ws_dev')!;
    state.workspaces = [workspace];
    state.panelOrder = [{ kind: 'workspace', id: workspace.id }];
    state.tabs = Object.fromEntries(Object.entries(state.tabs).filter(([, tab]) => tab.workspaceId === workspace.id));
    state.tabs[1006] = {
      ...state.tabs[1005], tabId: 1006, order: 5,
      title: 'v2.0 发布计划 · Notion', url: 'https://www.notion.so/tabspace-release',
      favIconUrl: DEMO_ICONS.notion, autoTag: { label: '计划', tone: 'soft' },
    };
    state.tabs[1007] = {
      ...state.tabs[1006], tabId: 1007, parentTabId: 1006, order: 6,
      title: '上线验收清单 · GitHub', url: 'https://github.com/tabspace/extension/issues/152',
      favIconUrl: DEMO_ICONS.github, autoTag: { label: '清单', tone: 'medium' },
    };
    state.tabs[1008] = {
      ...state.tabs[1005], tabId: 1008, order: 7,
      title: '性能优化指南 · MDN', url: 'https://developer.mozilla.org/zh-CN/docs/Web/Performance',
      favIconUrl: DEMO_ICONS.mdn, autoTag: { label: '文档', tone: 'subtle' },
    };
    workspace.rootOrder.splice(1, 0, { kind: 'tab', tabId: 1006 });
    workspace.rootOrder.push({ kind: 'tab', tabId: 1008 });
    return state;
  }, [sceneId, panelTheme, compact]);
  const todosLightState = useMemo(() => createDemoState('todos-themes', 'light'), []);
  const todosDarkState = useMemo(() => createDemoState('todos-themes', 'dark'), []);
  const isDarkBg = bgStyle === 'slate';

  // Auto-measure target DOM elements inside the canvas so arrows point with pixel precision
  const measureAnchors = useCallback(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const cRect = canvasEl.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) return;
    const scaleX = cRect.width / canvasW;
    const scaleY = cRect.height / canvasH;

    const next: Record<string, [number, number]> = {};
    const nextSec: Record<string, [number, number]> = {};
    const measureOne = (
      selector: string,
      edge: DoodleNote['targetEdge'],
      offset?: [number, number]
    ): [number, number] | null => {
      const target = canvasEl.querySelector(selector) as HTMLElement | null;
      if (!target) return null;
      const tRect = target.getBoundingClientRect();
      if (tRect.width === 0 && tRect.height === 0) return null;
      let px = 0;
      let py = 0;
      if (edge === 'left') {
        px = tRect.left;
        py = tRect.top + tRect.height / 2;
      } else if (edge === 'right') {
        px = tRect.right;
        py = tRect.top + tRect.height / 2;
      } else if (edge === 'top') {
        px = tRect.left + tRect.width / 2;
        py = tRect.top;
      } else if (edge === 'bottom') {
        px = tRect.left + tRect.width / 2;
        py = tRect.bottom;
      } else {
        px = tRect.left + tRect.width / 2;
        py = tRect.top + tRect.height / 2;
      }
      const [ox, oy] = offset ?? [0, 0];
      return [
        Math.round((px - cRect.left) / scaleX + ox),
        Math.round((py - cRect.top) / scaleY + oy),
      ];
    };

    for (const note of scene.notes) {
      const p1 = measureOne(note.targetSelector, note.targetEdge, note.targetOffset);
      if (p1) next[note.id] = p1;
      if (note.secondaryTargetSelector && note.secondaryTargetEdge) {
        const p2 = measureOne(
          note.secondaryTargetSelector,
          note.secondaryTargetEdge,
          note.secondaryTargetOffset
        );
        if (p2) nextSec[note.id] = p2;
      }
    }
    setAutoTips(next);
    setAutoSecondaryTips(nextSec);

    if (scene.id === 'browser-groups') {
      const pairs = [
        {
          id: 'b_blue',
          color: '#007aff',
          label: '= 同一个分组',
          fromSel: '.mock-tab-group.is-blue .mock-group-pill',
          toSel: '#ws-card-ws_dev .ws-header',
        },
      ];
      const bridges: Array<{
        id: string;
        color: string;
        label: string;
        from: [number, number];
        to: [number, number];
      }> = [];
      for (const p of pairs) {
        const fEl = canvasEl.querySelector(p.fromSel) as HTMLElement | null;
        const tEl = canvasEl.querySelector(p.toSel) as HTMLElement | null;
        if (!fEl || !tEl) continue;
        const fr = fEl.getBoundingClientRect();
        const tr = tEl.getBoundingClientRect();
        bridges.push({
          id: p.id,
          color: p.color,
          label: p.label,
          from: [
            Math.round((fr.left + fr.width / 2 - cRect.left) / scaleX),
            Math.round((fr.bottom - cRect.top) / scaleY + 4),
          ],
          to: [
            Math.round((tr.left - cRect.left) / scaleX - 6),
            Math.round((tr.top + tr.height / 2 - cRect.top) / scaleY),
          ],
        });
      }
      setSyncBridges(bridges);
    } else {
      setSyncBridges([]);
    }
  }, [scene, canvasW, canvasH]);
  // Batch export handlers outlive a scene render; always measure the current scene.
  const measureAnchorsRef = useRef(measureAnchors);
  measureAnchorsRef.current = measureAnchors;

  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(() => measureAnchors());
    const t1 = window.setTimeout(measureAnchors, 80);
    const t2 = window.setTimeout(measureAnchors, 220);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [measureAnchors, previewScale, panelTheme, sceneId, canvasSize]);

  // Drag handler for note block
  const startDragNote = (e: React.PointerEvent, note: DoodleNote) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const base = posOverrides[note.id] ?? { x: note.x, y: note.y };

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / previewScale;
      const dy = (ev.clientY - startY) / previewScale;
      setPosOverrides((prev) => ({
        ...prev,
        [note.id]: {
          x: Math.round(Math.max(8, Math.min(canvasW - 80, base.x + dx))),
          y: Math.round(Math.max(6, Math.min(canvasH - 40, base.y + dy))),
        },
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag handler for arrow tip
  const startDragTip = (e: React.PointerEvent, note: DoodleNote, currentTip: [number, number]) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const [bx, by] = currentTip;

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / previewScale;
      const dy = (ev.clientY - startY) / previewScale;
      setTipOverrides((prev) => ({
        ...prev,
        [note.id]: [
          Math.round(Math.max(8, Math.min(canvasW - 8, bx + dx))),
          Math.round(Math.max(8, Math.min(canvasH - 8, by + dy))),
        ],
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const captureCurrentCanvas = async (filename: string) => {
    if (!canvasRef.current) return;
    await document.fonts.ready;
    measureAnchorsRef.current();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const dataUrl = await capturePromoPng(canvasRef.current, canvasW, canvasH, exportScale);
    const a = document.createElement('a');
    a.download = filename;
    a.href = dataUrl;
    a.click();
  };

  const handleExportPng = async () => {
    if (!canvasRef.current || exporting) return;
    setExporting(true);
    setStatusMsg('正在生成高清 PNG…');
    await new Promise((r) => window.setTimeout(r, 40));
    try {
      await captureCurrentCanvas(
        `tabspace-${scene.order}-${scene.id}-${canvasW}x${canvasH}${exportSuffix}.png`
      );
      setStatusMsg(`已导出 ${exportDimensions} PNG`);
      window.setTimeout(() => setStatusMsg(''), 2800);
    } catch (err) {
      console.error('Export PNG failed:', err);
      setStatusMsg('导出失败，可切换纯净模式使用系统截图');
      window.setTimeout(() => setStatusMsg(''), 3500);
    } finally {
      setExporting(false);
    }
  };

  const handleExportAll = async () => {
    if (exporting) return;
    setExporting(true);
    const prevScene = sceneId;
    const prevBg = bgStyle;
    try {
      for (let i = 0; i < PROMO_SCENES.length; i++) {
        const item = PROMO_SCENES[i];
        setStatusMsg(`正在导出第 ${i + 1}/${PROMO_SCENES.length} 张（${item.label}）…`);
        setSceneId(item.id);
        setBgStyle(item.defaultBg);
        await new Promise((r) => window.setTimeout(r, 320));
        await captureCurrentCanvas(
          `tabspace-${item.order}-${item.id}-${canvasW}x${canvasH}${exportSuffix}.png`
        );
        await new Promise((r) => window.setTimeout(r, 180));
      }
      setSceneId(prevScene);
      setBgStyle(prevBg);
      setStatusMsg(`全部 ${PROMO_SCENES.length} 张 ${exportDimensions} PNG 导出完成`);
      window.setTimeout(() => setStatusMsg(''), 3200);
    } catch (err) {
      console.error('Batch export failed:', err);
      setSceneId(prevScene);
      setBgStyle(prevBg);
      setStatusMsg('批量导出中断，请重试单张导出');
      window.setTimeout(() => setStatusMsg(''), 3500);
    } finally {
      setExporting(false);
    }
  };

  const resetAllEdits = () => {
    setNoteOverrides({});
    setPosOverrides({});
    setTipOverrides({});
    window.setTimeout(measureAnchors, 40);
  };

  return (
    <div className="promo-studio">
      {!chromeHidden && (
        <div className="promo-toolbar">
          <div className="promo-toolbar-group">
            <span className="promo-tb-label">{PROMO_SCENES.length} 张套图</span>
            <div className="promo-seg">
              {PROMO_SCENES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`promo-seg-btn ${sceneId === s.id ? 'active' : ''}`}
                  onClick={() => handleSelectScene(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">尺寸</span>
            <div className="promo-seg">
              {(Object.keys(PROMO_DIMENSIONS) as PromoCanvasSize[]).map((size) => (
                <button key={size} type="button" className={`promo-seg-btn ${canvasSize === size ? 'active' : ''}`}
                  disabled={exporting} onClick={() => setCanvasSize(size)}>
                  {size.replace('x', '×')}
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">清晰度</span>
            <div className="promo-seg" role="group" aria-label="导出清晰度">
              {([1, 2] as const).map((scale) => (
                <button key={scale} type="button"
                  className={`promo-seg-btn ${exportScale === scale ? 'active' : ''}`}
                  aria-label={`${scale}x`}
                  aria-pressed={exportScale === scale}
                  title={`导出 ${canvasW * scale}×${canvasH * scale} PNG`}
                  disabled={exporting} onClick={() => setExportScale(scale)}>
                  {scale}x
                </button>
              ))}
            </div>
          </div>

          <div className="promo-toolbar-group">
            <span className="promo-tb-label">底色</span>
            <div className="promo-bg-dots">
              {(
                [
                  { id: 'paper', label: '暖白手账纸', swatch: '#faf8f4' },
                  { id: 'aurora', label: '柔光蓝紫', swatch: 'linear-gradient(135deg,#eef4ff,#f3ecff)' },
                  { id: 'mint', label: '清新薄荷', swatch: 'linear-gradient(135deg,#ecfdf5,#eff6ff)' },
                  { id: 'slate', label: '暗夜深灰', swatch: '#14151a' },
                ] as Array<{ id: PromoBgStyle; label: string; swatch: string }>
              ).map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  title={bg.label}
                  className={`promo-bg-dot ${bgStyle === bg.id ? 'active' : ''}`}
                  style={{ background: bg.swatch }}
                  onClick={() => setBgStyle(bg.id)}
                />
              ))}
            </div>
          </div>

          {sceneId !== 'todos-themes' && (
            <div className="promo-toolbar-group">
              <span className="promo-tb-label">面板</span>
              <div className="promo-seg">
                <button
                  type="button"
                  className={`promo-seg-btn ${panelTheme === 'light' ? 'active' : ''}`}
                  onClick={() => setPanelTheme('light')}
                >
                  浅色
                </button>
                <button
                  type="button"
                  className={`promo-seg-btn ${panelTheme === 'dark' ? 'active' : ''}`}
                  onClick={() => setPanelTheme('dark')}
                >
                  深色
                </button>
              </div>
            </div>
          )}

          <div className="promo-toolbar-group">
            <button
              type="button"
              className={`demo-pill-btn ${showDoodles ? 'is-on' : ''}`}
              onClick={() => setShowDoodles((v) => !v)}
              title="显示/隐藏手写批注与涂鸦箭头"
            >
              <PenTool size={13} />
              <span>手写涂鸦</span>
            </button>
            <button
              type="button"
              className="demo-pill-btn"
              onClick={resetAllEdits}
              title="重置所有文字、位置与箭头落点"
            >
              <RotateCcw size={13} />
            </button>
            <button
              type="button"
              className="demo-pill-btn"
              onClick={onToggleChromeHidden}
              title="隐藏工具栏全屏预览"
            >
              <Maximize2 size={13} />
            </button>
          </div>

          <div className="promo-toolbar-right">
            {statusMsg && <span className="promo-status">{statusMsg}</span>}
            <button
              type="button"
              className="promo-export-btn"
              disabled={exporting}
              onClick={handleExportPng}
            >
              <Download size={14} />
              <span>导出当前</span>
            </button>
            <button
              type="button"
              className="promo-export-all-btn"
              disabled={exporting}
              onClick={handleExportAll}
              title={`依次自动导出全部 ${PROMO_SCENES.length} 张宣传图 PNG`}
            >
              <Layers size={14} />
              <span>一键导出 {PROMO_SCENES.length} 张</span>
            </button>
          </div>
        </div>
      )}

      {chromeHidden && (
        <button
          type="button"
          className="demo-floating-restore"
          onClick={onToggleChromeHidden}
        >
          <Minimize2 size={14} />
          <span>退出纯净预览</span>
        </button>
      )}

      <div className="promo-stage-wrap" ref={stageWrapRef}>
        <div
          className="promo-stage-scaler"
          style={{
            width: canvasW * previewScale,
            height: canvasH * previewScale,
          }}
        >
          <div
            ref={canvasRef}
            className={`promo-canvas bg-${bgStyle} size-${canvasSize} scene-${scene.id} ${
              exporting ? 'is-exporting' : ''
            }`}
            style={{
              width: canvasW,
              height: canvasH,
              transform: `scale(${previewScale})`,
              transformOrigin: 'top left',
            }}
          >
            <div className="promo-bg-pattern" />
            {compact && (
              <div className="promo-compact-copy">
                <div className="promo-compact-brand"><img src="/icons/icon-48.png" alt="" />TabSpace</div>
                <h1>{COMPACT_HEADLINES[sceneId].map((line) => <span key={line}>{line}</span>)}</h1>
                <p>浏览器工作区助手</p>
                <span className="promo-compact-feature">{scene.label.slice(3)}</span>
              </div>
            )}

            {/* ==================== CENTERED CLEAN SUBJECT ==================== */}
            {scene.id === 'browser-groups' ? (
              <div className="center-chrome-window" data-theme={panelTheme}>
                <div className="mock-chrome-tabstrip">
                  <div className="mock-chrome-dots">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                  </div>
                  <div className="mock-tab-group is-blue">
                    <span className="mock-group-pill">产品研发 · v2.0</span>
                    <span className="mock-tab is-active">
                      <img src={DEMO_ICONS.github} alt="" />
                      <span>PR #148</span>
                    </span>
                    <span className="mock-tab">
                      <img src={DEMO_ICONS.github} alt="" />
                      <span>CI #92841</span>
                    </span>
                  </div>
                  <div className="mock-tab-group is-purple">
                    <span className="mock-group-pill">AI 与技术调研</span>
                  </div>
                  <div className="mock-tab-group is-teal">
                    <span className="mock-group-pill">灵感与阅读</span>
                  </div>
                  <span className="mock-tab">
                    <img src={DEMO_ICONS.huggingface} alt="" />
                    <span>Hugging Face</span>
                  </span>
                  <span className="mock-tab">
                    <img src={DEMO_ICONS.stackoverflow} alt="" />
                    <span>Stack...</span>
                  </span>
                </div>

                <div className="mock-chrome-omnibox">
                  <div className="mock-url-pill">
                    <Lock size={11} />
                    <span>github.com/tabspace/extension/pull/148</span>
                  </div>
                </div>

                <div className="mock-chrome-body">
                  <div className="mock-webpage-pane mock-webpage-minimal">
                    <div className="mock-page-skeleton is-faded">
                      <div className="sk-line w-60" />
                      <div className="sk-line w-80" />
                      <div className="sk-line w-70" />
                    </div>
                    <div className="mock-page-skeleton is-faded">
                      <div className="sk-line w-80" />
                      <div className="sk-line w-60" />
                      <div className="sk-line w-70" />
                    </div>
                  </div>
                  <div className="mock-sidepanel-pane">
                    <SidePanelApp embedded demoMode staticState={primaryState} />
                  </div>
                </div>
              </div>
            ) : scene.id === 'todos-themes' ? (
              <div className="center-dual-todos promo-real-todos">
                <div className="promo-device-frame center-todo-frame" data-theme="light">
                  <div className="promo-device-chrome">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">TabSpace · 浅色</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp embedded demoMode staticState={todosLightState} />
                  </div>
                </div>

                <div className="promo-device-frame center-todo-frame" data-theme="dark">
                  <div className="promo-device-chrome is-dark">
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">TabSpace · 深色</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp embedded demoMode staticState={todosDarkState} />
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`center-single-panel ${scene.id === 'quick-drop' ? 'promo-quick-drop-panel' : ''} ${
                  scene.id === 'workspace-actions' ? 'promo-reveal-row-actions' : ''
                }`}
              >
                <div className="promo-device-frame" data-theme={panelTheme}>
                  <div
                    className={`promo-device-chrome ${panelTheme === 'dark' ? 'is-dark' : ''}`}
                  >
                    <span className="dot r" />
                    <span className="dot y" />
                    <span className="dot g" />
                    <span className="promo-device-title">TabSpace 侧边栏</span>
                  </div>
                  <div className="promo-device-body">
                    <SidePanelApp
                      embedded
                      demoMode
                      staticState={primaryState}
                      forceOpenMenuWorkspaceId={
                        scene.id === 'workspace-actions' ? 'ws_ai' : undefined
                      }
                      demoQuickDropTabId={scene.id === 'quick-drop' ? 1005 : undefined}
                      demoInlineActionsTabId={scene.id === 'workspace-actions' ? 1001 : undefined}
                      forceOpenAddMenu={scene.id === 'widgets'}
                    />
                  </div>
                </div>
              </div>
            )}

            {scene.id === 'quick-drop' && (
              <div className="promo-drag-preview" aria-label="拖动中的标签页示意">
                <GripHorizontal size={14} />
                <img src={DEMO_ICONS.figma} alt="" />
                <span>TabSpace 2.0 组件设计规范</span>
                <MousePointer2 className="promo-drag-cursor" size={30} fill="currentColor" />
              </div>
            )}

            {/* ==================== Auto-Anchored + Draggable Handwritten Doodles ==================== */}
            {showDoodles && !compact && (
              <div className="promo-doodle-layer">
                <svg
                  className="promo-doodle-svg"
                  viewBox={`0 0 ${canvasW} ${canvasH}`}
                  width={canvasW}
                  height={canvasH}
                >
                  {/* Single clean 1-to-1 sync curve for Scene 02 (Blue Top Group <-> Blue Workspace) */}
                  {scene.id === 'browser-groups' &&
                    syncBridges.map((b) => {
                      const [fx, fy] = b.from;
                      const [tx, ty] = b.to;
                      const pathD = `M ${fx} ${fy} Q ${fx} ${ty}, ${tx} ${ty}`;
                      return (
                        <g key={b.id}>
                          <circle cx={fx} cy={fy} r="4.5" fill={b.color} />
                          <path
                            d={pathD}
                            fill="none"
                            stroke={b.color}
                            strokeWidth="2.8"
                            strokeDasharray="6 5"
                            strokeLinecap="round"
                          />
                          {renderArrowHead(tx, ty, 0, b.color)}
                        </g>
                      );
                    })}

                  {scene.notes.map((note) => {
                    const palette = ACCENT_COLORS[note.accent ?? 'orange'];
                    const strokeColor = isDarkBg ? palette.dark : palette.light;
                    const pos = posOverrides[note.id] ?? { x: note.x, y: note.y };
                    const tip = tipOverrides[note.id] ?? autoTips[note.id] ?? note.fallbackTip;
                    const secTip = autoSecondaryTips[note.id];
                    const isTopNote = note.targetEdge === 'top' && !note.secondaryTargetSelector;

                    if (scene.id === 'quick-drop') {
                      const direction = note.align === 'right' ? 1 : -1;
                      const sx = direction === 1 ? pos.x + note.width + 14 : pos.x - 16;
                      const sy = pos.y + 16;
                      const bracketX = secTip ? Math.max(tip[0], secTip[0]) + 10 : 0;
                      const tx = secTip ? bracketX + 4 : tip[0];
                      const ty = secTip ? (tip[1] + secTip[1]) / 2 : tip[1];
                      const reach = Math.min(48, Math.abs(tx - sx) * 0.5);
                      const cx = sx + direction * reach;
                      const d = `M ${sx} ${sy} Q ${cx} ${sy}, ${tx} ${ty}`;
                      const angle = Math.atan2(ty - sy, tx - cx) * 180 / Math.PI;
                      return (
                        <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                          {secTip && (
                            <path
                              d={`M ${bracketX - 7} ${Math.min(tip[1], secTip[1]) - 10} H ${bracketX} V ${Math.max(tip[1], secTip[1]) + 10} H ${bracketX - 7}`}
                              fill="none" stroke={strokeColor} strokeWidth="1.5"
                              strokeLinecap="round" strokeLinejoin="round" opacity="0.65"
                            />
                          )}
                          <path d={d} fill="none" stroke={strokeColor} strokeWidth="1.7" strokeLinecap="round" />
                          {renderArrowHead(tx, ty, angle, strokeColor, 7, 1.7)}
                          {!exporting && (
                            <circle
                              cx={tip[0]} cy={tip[1]} r="11" className="doodle-tip-handle"
                              onPointerDown={(e) => startDragTip(e, note, tip)}
                            />
                          )}
                        </g>
                      );
                    }

                    // True Y-shaped forked arrow when two targets exist (one stem -> two clean downward prongs)
                    if (secTip) {
                      const sx = note.align === 'right' ? pos.x + note.width + 8 : pos.x - 8;
                      const sy = pos.y + 20;
                      const forkX = Math.round((tip[0] + secTip[0]) / 2);
                      const forkY = Math.min(tip[1], secTip[1]) - 26;
                      const stemD = `M ${sx} ${sy} Q ${Math.round((sx + forkX) / 2)} ${Math.min(sy, forkY) - 6} ${forkX} ${forkY}`;
                      const prong1D = `M ${forkX} ${forkY} Q ${tip[0]} ${forkY + 6} ${tip[0]} ${tip[1]}`;
                      const prong2D = `M ${forkX} ${forkY} Q ${secTip[0]} ${forkY + 6} ${secTip[0]} ${secTip[1]}`;
                      return (
                        <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                          <path
                            d={stemD}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.5"
                            strokeLinecap="round"
                          />
                          <path
                            d={prong1D}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.4"
                            strokeLinecap="round"
                          />
                          <path
                            d={prong2D}
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth="2.4"
                            strokeLinecap="round"
                          />
                          {renderArrowHead(tip[0], tip[1], 90, strokeColor)}
                          {renderArrowHead(secTip[0], secTip[1], 90, strokeColor)}
                          {!exporting && (
                            <circle
                              cx={tip[0]}
                              cy={tip[1]}
                              r="11"
                              className="doodle-tip-handle"
                              onPointerDown={(e) => startDragTip(e, note, tip)}
                            />
                          )}
                        </g>
                      );
                    }

                    const { d, angleDeg } = computeArrowPath(
                      pos.x,
                      pos.y,
                      note.width,
                      note.align,
                      tip,
                      note.curveSign ?? -1,
                      isTopNote
                    );
                    return (
                      <g key={note.id} data-promo-arrow={note.id} data-promo-target={note.targetSelector}>
                        {/* Subtle anchor halo & dot right at the target control edge */}
                        <circle cx={tip[0]} cy={tip[1]} r="7" fill={strokeColor} opacity="0.16" />
                        <circle cx={tip[0]} cy={tip[1]} r="3.2" fill={strokeColor} />
                        <path
                          d={d}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                        />
                        {renderArrowHead(tip[0], tip[1], angleDeg, strokeColor)}

                        {/* Draggable tip handle (hidden during PNG export) */}
                        {!exporting && (
                          <circle
                            cx={tip[0]}
                            cy={tip[1]}
                            r="11"
                            className="doodle-tip-handle"
                            onPointerDown={(e) => startDragTip(e, note, tip)}
                          >
                            <title>拖动箭头尖端自由调整指向</title>
                          </circle>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {scene.notes.map((note) => {
                  const palette = ACCENT_COLORS[note.accent ?? 'orange'];
                  const color = isDarkBg ? palette.dark : palette.light;
                  const ov = noteOverrides[note.id];
                  const pos = posOverrides[note.id] ?? { x: note.x, y: note.y };
                  const text = ov?.text ?? note.text;
                  const sub = ov?.sub ?? note.sub;
                  return (
                    <div
                      key={note.id}
                      data-promo-note={note.id}
                      className={`doodle-note align-${note.align}`}
                      style={{
                        left: pos.x,
                        top: pos.y,
                        width: note.width,
                        transform: `rotate(${note.rotate ?? 0}deg)`,
                        color,
                      }}
                    >
                      {!exporting && (
                        <button
                          type="button"
                          className="doodle-drag-handle"
                          title="拖动移动手写标注位置"
                          onPointerDown={(e) => startDragNote(e, note)}
                        >
                          <GripHorizontal size={13} />
                        </button>
                      )}
                      <div
                        className="doodle-note-title"
                        contentEditable
                        suppressContentEditableWarning
                        onBlur={(e) =>
                          setNoteOverrides((prev) => ({
                            ...prev,
                            [note.id]: {
                              ...prev[note.id],
                              text: e.currentTarget.textContent ?? note.text,
                            },
                          }))
                        }
                      >
                        {renderPromoText(text)}
                      </div>
                      {sub && (
                        <div
                          className="doodle-note-sub"
                          contentEditable
                          suppressContentEditableWarning
                          onBlur={(e) =>
                            setNoteOverrides((prev) => ({
                              ...prev,
                              [note.id]: {
                                ...prev[note.id],
                                sub: e.currentTarget.textContent ?? note.sub,
                              },
                            }))
                          }
                        >
                          {renderPromoText(sub)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {!chromeHidden && (
        <div className="promo-footer-hint">
          <span>
            自动 DOM 精准锚定 · 悬停手写文字可拖顶部把手挪位，拖动箭头尖端圆点可任意调整指向（导出 PNG 自动隐藏手柄）
          </span>
          <span className="promo-footer-toggle" onClick={() => setShowDoodles((v) => !v)}>
            {showDoodles ? <Eye size={12} /> : <EyeOff size={12} />}
            <span>{showDoodles ? '手写涂鸦已开启' : '手写涂鸦已隐藏'}</span>
          </span>
        </div>
      )}
    </div>
  );
};
