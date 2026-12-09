import { DEMO_ICONS } from './demoIcons';
import type { AppState, SedentaryDailyStat, ThemeMode } from '../shared/types';
import { getRecentDateKeys } from '../shared/widgets';

export type PromoSceneId =
  | 'tree-tags'
  | 'browser-groups'
  | 'workspace-actions'
  | 'widgets'
  | 'todos-themes'
  | 'quick-drop';

export type DemoPresetId = 'overview' | PromoSceneId;

export function createDemoState(
  preset: DemoPresetId = 'overview',
  theme: ThemeMode = 'light'
): AppState {
  const now = Date.now();
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;

  const recent7 = getRecentDateKeys(7, now);
  const demoStandUps = [5, 7, 6, 8, 5, 6, 4];
  const demoLongestMins = [48, 42, 51, 45, 55, 44, 46];
  const demoDailyStats: SedentaryDailyStat[] = recent7.map((date, idx) => ({
    date,
    standUps: demoStandUps[idx] ?? 5,
    longestSitMs: (demoLongestMins[idx] ?? 45) * 60_000,
  }));

  // ==================== Scene 4: Widgets Showcase ====================
  if (preset === 'widgets') {
    const workspaceDemo = createDemoState('browser-groups', theme);
    const workspace = workspaceDemo.workspaces[0];
    return {
      version: 1,
      workspaces: [workspace],
      widgets: [
        {
          id: 'wgt_quicklinks',
          type: 'quickLinks',
          name: '常用入口',
          color: 'indigo',
          config: { visibleRows: 2, showLabels: true },
          links: [
            { id: 'ql_1', title: 'GitHub', url: 'https://github.com', favIconUrl: DEMO_ICONS.github, createdAt: now - 8000 },
            { id: 'ql_2', title: 'Figma', url: 'https://www.figma.com', favIconUrl: DEMO_ICONS.figma, createdAt: now - 7000 },
            { id: 'ql_3', title: 'Notion', url: 'https://www.notion.so', favIconUrl: DEMO_ICONS.notion, createdAt: now - 6000 },
            { id: 'ql_4', title: 'ChatGPT', url: 'https://chatgpt.com', favIconUrl: DEMO_ICONS.chatgpt, createdAt: now - 5000 },
            { id: 'ql_5', title: 'Vercel', url: 'https://vercel.com', favIconUrl: DEMO_ICONS.vercel, createdAt: now - 4000 },
            { id: 'ql_6', title: 'Linear', url: 'https://linear.app', favIconUrl: DEMO_ICONS.linear, createdAt: now - 3000 },
            { id: 'ql_7', title: 'MDN', url: 'https://developer.mozilla.org', favIconUrl: DEMO_ICONS.mdn, createdAt: now - 2000 },
            { id: 'ql_8', title: 'B站', url: 'https://www.bilibili.com', favIconUrl: DEMO_ICONS.bilibili, createdAt: now - 1000 },
          ],
          createdAt: now - 86400_000,
          updatedAt: now - 1000,
        },
        {
          id: 'wgt_sedentary',
          type: 'sedentary',
          name: '久坐提醒',
          color: 'green',
          config: {
            intervalMinutes: 45,
            soundEnabled: false,
          },
          runtime: {
            status: 'running',
            startedAt: now - 16 * 60_000 - 18_000,
            dueAt: now + 28 * 60_000 + 42_000,
            startedDate: todayStr,
            overdueAlertCount: 0,
            nextReminderAt: now + 28 * 60_000 + 42_000,
            dailyStats: demoDailyStats,
          },
          createdAt: now - 86400_000,
          updatedAt: now - 1000,
        },
      ],
      panelOrder: [
        { kind: 'widget', id: 'wgt_quicklinks' },
        { kind: 'widget', id: 'wgt_sedentary' },
        { kind: 'workspace', id: workspace.id },
      ],
      tabs: Object.fromEntries(
        Object.entries(workspaceDemo.tabs).filter(([, tab]) => tab.workspaceId === workspace.id)
      ),
      archives: [],
      settings: {
        theme,
        autoHideSidePanelOnFullscreen: true,
        smartGroupEnabled: true,
        smartGroupThreshold: 2,
        dedupEnabled: false,
        dedupNormalizeUrl: true,
        todoReminderEnabled: true,
        todoReminderLeadMinutes: 15,
        cleanupStaleDays: 7,
        tagRules: [],
        smartGroupRules: [],
      },
    };
  }

  // ==================== Base Workspaces & Tabs ====================
  const isTreeTags = preset === 'tree-tags';
  const isBrowserGroups = preset === 'browser-groups';
  const isActions = preset === 'workspace-actions';
  const isTodos = preset === 'todos-themes';
  const isOverview = preset === 'overview';
  const isQuickDrop = preset === 'quick-drop';

  const endOfToday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
    23,
    59,
    30
  ).getTime();
  const safeCountdownDue = Math.min(endOfToday, now + 38 * 60_000);
  const safeLaterTodayDue = Math.min(endOfToday, now + 3 * 3600_000);

  const workspaces: AppState['workspaces'] = [
    {
      id: 'ws_dev',
      name: '产品研发 · v2.0',
      color: 'blue',
      windowId: 1,
      chromeGroupId: 101,
      collapsed: false,
      activeTab: isTodos ? 'todos' : 'tree',
      todos: isTodos
        ? [
            {
              id: 'td_2',
              title: '核对 Figma 2.0 深色模式视觉规范',
              completed: false,
              dueAt: safeCountdownDue > now + 60_000 ? safeCountdownDue : now + 2 * 60_000,
              isCountdown: true,
              createdAt: now - 3600_000,
            },
            {
              id: 'td_3',
              title: '发布 Chrome 商店宣传图与更新日志',
              completed: false,
              dueAt: safeLaterTodayDue > now + 60_000 ? safeLaterTodayDue : endOfToday,
              createdAt: now - 1800_000,
            },
          ]
        : [
            {
              id: 'td_1',
              title: '合入 PR #148 树形标签拖拽优化',
              completed: true,
              createdAt: now - 7200_000,
            },
            {
              id: 'td_2',
              title: '核对 Figma 2.0 深色模式视觉规范',
              completed: false,
              dueAt: safeCountdownDue > now + 60_000 ? safeCountdownDue : now + 2 * 60_000,
              isCountdown: true,
              createdAt: now - 3600_000,
            },
            {
              id: 'td_3',
              title: '发布 Chrome 商店宣传图与更新日志',
              completed: false,
              dueAt: safeLaterTodayDue > now + 60_000 ? safeLaterTodayDue : endOfToday,
              createdAt: now - 1800_000,
            },
          ],
      dividers: isTreeTags || isOverview || isActions ? [{ id: 'div_design', label: '设计 & 需求' }] : [],
      rootOrder: isBrowserGroups
        ? [{ kind: 'tab', tabId: 1001 }]
        : isActions
          ? [
              { kind: 'tab', tabId: 1001 },
              { kind: 'divider', id: 'div_design' },
              { kind: 'tab', tabId: 1005 },
            ]
          : [
              { kind: 'tab', tabId: 1001 },
              { kind: 'divider', id: 'div_design' },
              { kind: 'tab', tabId: 1005 },
            ],
      createdAt: now - 86400_000 * 3,
      updatedAt: now - 600_000,
    },
    {
      id: 'ws_ai',
      name: 'AI 与技术调研',
      color: 'purple',
      windowId: 1,
      chromeGroupId: 102,
      collapsed: isTodos || isBrowserGroups,
      activeTab: 'tree',
      todos: [
        {
          id: 'td_ai_1',
          title: '整理 Prompt 评测集与模型延迟对比',
          completed: false,
          dueAt: now + 2 * 3600_000,
          createdAt: now - 3600_000,
        },
        {
          id: 'td_ai_2',
          title: '调研浏览器侧边栏离线导出方案',
          completed: false,
          createdAt: now - 1800_000,
        },
      ],
      dividers: [],
      rootOrder: isOverview
        ? [
            { kind: 'tab', tabId: 2001 },
            { kind: 'tab', tabId: 2002 },
            { kind: 'tab', tabId: 2003 },
            { kind: 'tab', tabId: 2004 },
          ]
        : [
            { kind: 'tab', tabId: 2001 },
            { kind: 'tab', tabId: 2002 },
            { kind: 'tab', tabId: 2003 },
          ],
      createdAt: now - 86400_000 * 2,
      updatedAt: now - 1200_000,
    },
  ];

  if (isBrowserGroups || isOverview || isTodos || isQuickDrop) {
    workspaces.push({
      id: 'ws_reading',
      name: '灵感与阅读',
      color: 'teal',
      windowId: 1,
      chromeGroupId: 103,
      collapsed: true,
      activeTab: 'tree',
      todos: [
        {
          id: 'td_r_1',
          title: '精读 Apple HIG 动效章节',
          completed: false,
          createdAt: now - 1200_000,
        },
      ],
      dividers: [],
      rootOrder: [
        { kind: 'tab', tabId: 3001 },
        { kind: 'tab', tabId: 3002 },
        { kind: 'tab', tabId: 3003 },
      ],
      createdAt: now - 86400_000,
      updatedAt: now - 2400_000,
    });
  }

  const widgets: AppState['widgets'] = [];
  if (isOverview) {
    widgets.push(
      {
        id: 'wgt_quicklinks',
        type: 'quickLinks',
        name: '常用入口',
        color: 'indigo',
        config: { visibleRows: 1, showLabels: true },
        links: [
          { id: 'ql_1', title: 'GitHub', url: 'https://github.com', favIconUrl: DEMO_ICONS.github, createdAt: now - 5000 },
          { id: 'ql_2', title: 'Figma', url: 'https://www.figma.com', favIconUrl: DEMO_ICONS.figma, createdAt: now - 4000 },
          { id: 'ql_3', title: 'Notion', url: 'https://www.notion.so', favIconUrl: DEMO_ICONS.notion, createdAt: now - 3000 },
          { id: 'ql_4', title: 'ChatGPT', url: 'https://chatgpt.com', favIconUrl: DEMO_ICONS.chatgpt, createdAt: now - 2000 },
        ],
        createdAt: now - 86400_000,
        updatedAt: now - 1000,
      },
      {
        id: 'wgt_sedentary',
        type: 'sedentary',
        name: '久坐提醒',
        color: 'green',
        config: {
          intervalMinutes: 45,
          soundEnabled: false,
        },
        runtime: {
          status: 'running',
          startedAt: now - 16 * 60_000 - 18_000,
          dueAt: now + 28 * 60_000 + 42_000,
          startedDate: todayStr,
          overdueAlertCount: 0,
          nextReminderAt: now + 28 * 60_000 + 42_000,
          dailyStats: demoDailyStats,
        },
        createdAt: now - 86400_000,
        updatedAt: now - 1000,
      }
    );
  }

  const panelOrder: AppState['panelOrder'] = isOverview
    ? [
        { kind: 'widget', id: 'wgt_quicklinks' },
        { kind: 'workspace', id: 'ws_dev' },
        { kind: 'workspace', id: 'ws_ai' },
        { kind: 'widget', id: 'wgt_sedentary' },
        { kind: 'workspace', id: 'ws_reading' },
      ]
    : workspaces.map((w) => ({ kind: 'workspace' as const, id: w.id }));

  const tabs: AppState['tabs'] = {
    // Workspace 1: 产品研发 · v2.0
    1001: {
      tabId: 1001,
      windowId: 1,
      workspaceId: 'ws_dev',
      parentTabId: null,
      order: 0,
      url: 'https://github.com/tabspace/extension/pull/148',
      title: 'feat: 树形标签拖拽排序 #148',
      favIconUrl: DEMO_ICONS.github,
      discarded: false,
      active: true,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: 'PR', tone: 'deep', ruleId: 'demo_pr' },
      manualTag: null,
      openedExternally: false,
    },
    1002: {
      tabId: 1002,
      windowId: 1,
      workspaceId: 'ws_dev',
      parentTabId: 1001,
      order: 1,
      url: 'https://github.com/tabspace/extension/actions/runs/92841',
      title: 'CI Build & TypeCheck #92841',
      favIconUrl: DEMO_ICONS.github,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: 'CI', tone: 'soft', ruleId: 'demo_ci' },
      manualTag: null,
      openedExternally: false,
    },
    1005: {
      tabId: 1005,
      windowId: 1,
      workspaceId: isBrowserGroups ? null : 'ws_dev',
      parentTabId: null,
      order: 4,
      url: 'https://www.figma.com/design/tabspace-v2-ui',
      title: 'TabSpace 2.0 组件设计规范',
      favIconUrl: DEMO_ICONS.figma,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '设计稿', tone: 'medium', ruleId: 'demo_figma' },
      manualTag: null,
      openedExternally: false,
    },

    // Workspace 2: AI 与技术调研（平级结构）
    2001: {
      tabId: 2001,
      windowId: 1,
      workspaceId: 'ws_ai',
      parentTabId: null,
      order: 0,
      url: 'https://chatgpt.com/c/demo-architecture',
      title: 'ChatGPT · 扩展架构与性能优化',
      favIconUrl: DEMO_ICONS.chatgpt,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: 'AI', tone: 'deep', ruleId: 'demo_ai' },
      manualTag: null,
      openedExternally: false,
    },
    2002: {
      tabId: 2002,
      windowId: 1,
      workspaceId: 'ws_ai',
      parentTabId: null,
      order: 1,
      url: 'https://claude.ai/chat/demo-copywriting',
      title: 'Claude · 产品宣传文案打磨',
      favIconUrl: DEMO_ICONS.claude,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: 'AI', tone: 'deep', ruleId: 'demo_ai' },
      manualTag: null,
      openedExternally: false,
    },
  };

  if (isTreeTags || isOverview) {
    tabs[1003] = {
      tabId: 1003,
      windowId: 1,
      workspaceId: 'ws_dev',
      parentTabId: 1002,
      order: 2,
      url: 'https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_grid_layout',
      title: 'CSS 网格布局指南 — MDN',
      favIconUrl: DEMO_ICONS.mdn,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '文档', tone: 'subtle', ruleId: 'demo_doc' },
      manualTag: null,
      openedExternally: false,
    };
    tabs[1004] = {
      tabId: 1004,
      windowId: 1,
      workspaceId: 'ws_dev',
      parentTabId: 1001,
      order: 3,
      url: 'https://vercel.com/tabspace/preview-148',
      title: 'Preview · tabspace-v2.vercel.app',
      favIconUrl: DEMO_ICONS.vercel,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '预览', tone: 'medium', ruleId: 'demo_preview' },
      manualTag: null,
      openedExternally: false,
    };
  }

  if (isOverview) {
    tabs[1006] = {
      tabId: 1006,
      windowId: 1,
      workspaceId: 'ws_dev',
      parentTabId: 1005,
      order: 5,
      url: 'https://www.notion.so/tabspace/v2-prd',
      title: 'v2.0 工作区 PRD 文档 — Notion',
      favIconUrl: DEMO_ICONS.notion,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '需求', tone: 'soft', ruleId: 'demo_prd' },
      manualTag: null,
      openedExternally: false,
    };
  }

  if (isOverview || isActions) {
    tabs[2003] = {
      tabId: 2003,
      windowId: 1,
      workspaceId: 'ws_ai',
      parentTabId: null,
      order: 2,
      url: 'https://docs.cursor.com/context/rules',
      title: 'Cursor Rules 最佳实践文档',
      favIconUrl: DEMO_ICONS.cursor,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '文档', tone: 'soft', ruleId: 'demo_doc' },
      manualTag: null,
      openedExternally: false,
    };
  }

  if (isOverview) {
    tabs[2004] = {
      tabId: 2004,
      windowId: 1,
      workspaceId: 'ws_ai',
      parentTabId: null,
      order: 3,
      url: 'https://www.ruanyifeng.com/blog/weekly/',
      title: '科技爱好者周刊：前端新工具',
      favIconUrl: DEMO_ICONS.ruanyifeng,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '周刊', tone: 'medium', ruleId: 'demo_weekly' },
      manualTag: null,
      openedExternally: false,
    };
    tabs[2005] = {
      tabId: 2005,
      windowId: 1,
      workspaceId: 'ws_ai',
      parentTabId: 2004,
      order: 4,
      url: 'https://tailwindcss.com/blog/tailwindcss-v4',
      title: 'Tailwind CSS v4.0 发布说明',
      favIconUrl: DEMO_ICONS.tailwind,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '延伸', tone: 'subtle', ruleId: 'demo_read' },
      manualTag: null,
      openedExternally: false,
    };
  }

  if (isBrowserGroups || isOverview || isTodos || isQuickDrop) {
    tabs[3001] = {
      tabId: 3001,
      windowId: 1,
      workspaceId: 'ws_reading',
      parentTabId: null,
      order: 0,
      url: 'https://sspai.com/post/efficiency-workflow',
      title: '少数派 · 高效浏览器工作流',
      favIconUrl: DEMO_ICONS.sspai,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '效率', tone: 'soft', ruleId: 'demo_eff' },
      manualTag: null,
      openedExternally: false,
    };
    tabs[3002] = {
      tabId: 3002,
      windowId: 1,
      workspaceId: 'ws_reading',
      parentTabId: null,
      order: 1,
      url: 'https://web.okjike.com/topic/indie-hackers',
      title: '即刻 · 独立开发者圈子',
      favIconUrl: DEMO_ICONS.jike,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: null,
      manualTag: null,
      openedExternally: false,
    };
    tabs[3003] = {
      tabId: 3003,
      windowId: 1,
      workspaceId: 'ws_reading',
      parentTabId: null,
      order: 2,
      url: 'https://www.bilibili.com/video/BV1demo',
      title: 'B站 · Apple HIG 动效拆解',
      favIconUrl: DEMO_ICONS.bilibili,
      discarded: false,
      active: false,
      audible: true,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '视频', tone: 'medium', ruleId: 'demo_video' },
      manualTag: null,
      openedExternally: false,
    };
  }

  if (isBrowserGroups || isOverview) {
    tabs[4001] = {
      tabId: 4001,
      windowId: 1,
      workspaceId: null,
      parentTabId: null,
      order: 0,
      url: 'https://huggingface.co/models',
      title: 'Hugging Face · 热门开源模型',
      favIconUrl: DEMO_ICONS.huggingface,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '开源', tone: 'soft', ruleId: 'demo_oss' },
      manualTag: null,
      openedExternally: true,
    };
    tabs[4002] = {
      tabId: 4002,
      windowId: 1,
      workspaceId: null,
      parentTabId: null,
      order: 1,
      url: 'https://stackoverflow.com/questions/css-subgrid',
      title: 'Stack Overflow · CSS Subgrid 指南',
      favIconUrl: DEMO_ICONS.stackoverflow,
      discarded: false,
      active: false,
      audible: false,
      muted: false,
      status: 'complete',
      collapsed: false,
      autoTag: { label: '问答', tone: 'subtle', ruleId: 'demo_qa' },
      manualTag: null,
      openedExternally: true,
    };
  }

  return {
    version: 1,
    workspaces,
    widgets,
    panelOrder,
    tabs,
    archives: [],
    settings: {
      theme,
      autoHideSidePanelOnFullscreen: true,
      smartGroupEnabled: true,
      smartGroupThreshold: 2,
      dedupEnabled: false,
      dedupNormalizeUrl: true,
      todoReminderEnabled: true,
      todoReminderLeadMinutes: 15,
      cleanupStaleDays: 7,
      tagRules: [],
      smartGroupRules: [],
    },
  };
}
