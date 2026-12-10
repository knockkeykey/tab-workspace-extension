export interface GuideRow {
  id: string;
  label: string;
  tag?: string;
  depth?: number;
  done?: boolean;
}

export interface GuideTopic {
  id: string;
  title: string;
  need: string;
  steps: [string, string, string];
  result: string;
  note?: string;
  settingsTarget?: string;
  demo: {
    title: string;
    action: string;
    afterTitle?: string;
    before: GuideRow[];
    after: GuideRow[];
    kind?: 'tree' | 'search' | 'todo' | 'tag' | 'restore';
  };
}

export interface GuideCategory {
  id: string;
  title: string;
  description: string;
  topics: GuideTopic[];
}

const row = (id: string, label: string, extra: Omit<GuideRow, 'id' | 'label'> = {}): GuideRow => ({ id, label, ...extra });
const pages = [row('design', '产品设计稿'), row('issue', '本周待处理问题'), row('doc', '项目说明文档')];

// Illustrative rows only: this guide never reads or changes the user's browser tabs.
export const GUIDE_CATEGORIES: GuideCategory[] = [
  {
    id: 'organize', title: '整理网页', description: '把同一件事的网页放在一起。',
    topics: [
      {
        id: 'workspace', title: '给一件事建一个工作区', need: '工作、学习的网页混在一起，切换事情时总要重新找。',
        steps: ['点击侧栏顶部「＋」，新建工作区。', '双击工作区名称，改成「本周项目」等好认的名字。', '把相关网页拖进去；点击工作区左侧小箭头可折叠或展开。'],
        result: '同一件事的网页放在一组，下次展开就能接着做。',
        note: '工作区右上角「＋」可直接在组内新建网页；「更多操作」里可以换颜色。',
        demo: { title: '未分组', action: '新建「本周项目」，拖入网页', afterTitle: '本周项目', before: pages, after: pages.map(p => ({ ...p, depth: 1 })) },
      },
      {
        id: 'tree', title: '拖出网页之间的关系', need: '同一个问题开了好几个参考页，想知道它们属于谁。',
        steps: ['按住网页行，拖到另一网页下方的缩进位置。', '看到放置提示后松手，参考页就成为它的子页面。', '点击左侧小箭头，收起或展开这组子页面。'],
        result: '主页面带着参考页一起放，浏览关系更清楚。',
        note: '拖到同级提示位置可取消缩进。关闭按钮默认关单页；按住 Shift 或 Alt 再点，会关闭整组子页面。',
        demo: { title: '本周项目', action: '把说明文档拖到设计稿下面', before: pages, after: [pages[0], { ...pages[2], depth: 1 }, pages[1]], kind: 'tree' },
      },
      {
        id: 'dividers', title: '用分隔线划出小段落', need: '一个工作区里网页很多，还想分成「进行中」「参考资料」。',
        steps: ['在工作区「更多操作」中添加分隔线。', '双击分隔线文字，写上这一段的名字。', '拖动分隔线和网页，排成你习惯的顺序。'],
        result: '不用再建一个工作区，也能把一大组网页分清楚。',
        note: '工作区和小组件也可以拖动排序。',
        demo: { title: '本周项目', action: '添加分隔线「参考资料」', before: pages, after: [pages[0], pages[1], row('divider', '── 参考资料 ──'), pages[2]] },
      },
      {
        id: 'windows', title: '在不同窗口之间搬网页', need: '网页开在另一个浏览器窗口，想集中到手头这一组。',
        steps: ['在侧栏的窗口栏里，选择要查看的窗口。', '拖动网页到目标窗口按钮，或目标工作区的放置位置。', '切到目标窗口，查看移动后的网页。'],
        result: '网页跟着工作走，不必复制网址再重新打开。',
        demo: { title: '窗口 1 · 本周项目', action: '拖到「窗口 2」', afterTitle: '窗口 2 · 未分组', before: pages, after: [pages[2]] },
      },
      {
        id: 'noise', title: '清掉工作区里的噪音', need: '同一组里积累了没用的网页，想先检查再清理。',
        steps: ['点击工作区右上角「清理噪音标签」。', '查看候选列表，确认哪些网页要关闭。', '确认清理，保留仍然要用的网页。'],
        result: '工作区留下需要的内容，减少找网页时的干扰。',
        note: '清理会关闭所选网页；先检查列表中是否有还没保存的内容。',
        demo: { title: '本周项目', action: '检查候选，确认清理', before: [...pages.slice(0, 2), row('noise', '待清理的网页', { tag: '候选' })], after: pages.slice(0, 2) },
      },
    ],
  },
  {
    id: 'find', title: '快速找回', description: '少翻列表，直接回到需要的网页。',
    topics: [
      {
        id: 'search', title: '搜名字，不再一行行翻', need: '记得网页的大概名字，却忘了放在哪个工作区。',
        steps: ['点击侧栏顶部搜索框。', '输入网页名、网址、标签或工作区名称。', '点击找到的网页，切换过去。'],
        result: '只看匹配的结果，更快找到要用的网页。',
        note: '搜索框里按 Esc 可先清空搜索，再按一次离开搜索框。',
        demo: { title: '所有网页', action: '在搜索框输入「设计」', before: pages, after: [pages[0]], kind: 'search' },
      },
      {
        id: 'locate', title: '看看当前网页放在哪', need: '网页就在眼前，但侧栏太长，不知道它属于哪一组。',
        steps: ['点击侧栏顶部「定位当前标签所在工作区」按钮。', '侧栏会找到当前网页所在的位置。', '查看高亮行，继续整理或打开相关网页。'],
        result: '浏览器里的当前页，与侧栏里的位置对应起来。',
        demo: { title: '本周项目', action: '点击顶部定位按钮', before: pages, after: [pages[0], { ...pages[1], tag: '当前网页' }, pages[2]] },
      },
      {
        id: 'recent', title: '回到刚才看的网页', need: '刚跳去看了别的资料，现在想接着看上一页。',
        steps: ['点击侧栏顶部的最近访问按钮，返回刚才的网页。', '想选别的记录时，右键点击或长按这个按钮。', '从列表中选择要回去的网页。'],
        result: '在最近浏览的网页之间切换，不用重新搜索。',
        demo: { title: '最近访问', action: '返回刚才看的设计稿', before: [pages[1], pages[0], pages[2]], after: [{ ...pages[0], tag: '已切换' }, pages[1], pages[2]] },
      },
      {
        id: 'playing', title: '一键静音正在出声的网页', need: '有网页在播放声音，想马上安静下来。',
        steps: ['点击侧栏顶部的喇叭按钮，静音所有窗口中正在出声的标签页。', '静音后按钮变成带斜线的喇叭，再点一次恢复声音。', '原本已静音的网页保持原状；没有声音且没有待恢复的标签页时，按钮自动隐藏。'],
        result: '立即静音，需要时一键恢复声音。',
        demo: { title: '打开的网页', action: '点击喇叭按钮', afterTitle: '已静音', before: [pages[0], row('music', '背景音乐', { tag: '播放中' }), pages[2]], after: [row('music', '背景音乐', { tag: '已静音' })] },
      },
      {
        id: 'dedup', title: '重复链接直接回到旧页', need: '从聊天软件再点一次链接，浏览器又多开了同一个网页。',
        steps: ['在设置中开启「重复链接自动定位」。', '再次打开当前窗口、同一工作区已经有的链接。', 'TabSpace 会切回已有网页，减少重复打开。'],
        result: '同一个链接尽量只留一份，侧栏更清爽。',
        note: '只在当前窗口、同一工作区内检查；未分组页面只与未分组页面比较。手动点击「复制副本」会保留新页；相似但地址不同的链接不一定会被视为重复。',
        settingsTarget: 'links-reminders',
        demo: { title: '本周项目', action: '再次打开同一个链接', before: [pages[0], row('copy', '产品设计稿', { tag: '新打开' }), pages[2]], after: [{ ...pages[0], tag: '回到旧页' }, pages[2]] },
      },
    ],
  },
  {
    id: 'tasks', title: '待办与提醒', description: '把要做的事留在相关网页旁边。',
    topics: [
      {
        id: 'todos', title: '在工作区里记下一件事', need: '看着网页想起一个任务，不想换工具再记一遍。',
        steps: ['在工作区的待办输入框写下任务，按回车保存。', '需要截止时间时，打开时间选择器设置日期和时间。', '完成后勾选任务。'],
        result: '任务和相关网页放在一起，打开工作区就知道下一步做什么。',
        settingsTarget: 'links-reminders', note: '到期前桌面提醒需要在设置中开启；能否显示也受系统通知权限影响。',
        demo: { title: '本周项目 · 待办', action: '完成任务后勾选', before: [row('todo', '检查设计稿'), row('reply', '回复评审意见')], after: [row('todo', '检查设计稿', { done: true }), row('reply', '回复评审意见')], kind: 'todo' },
      },
      {
        id: 'calendar', title: '按日期安排待办', need: '想看看哪天要做什么，也想直接给某一天加任务。',
        steps: ['打开工作区里的月历。', '选择日期，查看或安排这一天的待办。', '确认输入框旁的日期提示，再添加任务。'],
        result: '任务带上日期，不再只堆在一个列表里。',
        note: '取消输入框旁的日期绑定，可以新建没有日期的待办。',
        demo: { title: '工作区月历', action: '选择日期，再添加待办', afterTitle: '选中的日期 · 待办', before: [row('day', '选一个日期')], after: [row('day', '选中的日期', { tag: '已绑定' }), row('task', '准备评审资料')], kind: 'todo' },
      },
      {
        id: 'quicklinks', title: '把常用网址放在手边', need: '每天都要打开几个固定网站，不想一直占着标签页。',
        steps: ['点击侧栏顶部「＋」，添加常用链接小组件。', '把网页拖进小组件，或点击「手动添加」。', '下次点击保存的链接就能打开。'],
        result: '常用入口随手可达，网页关掉也能找回来。',
        demo: { title: '常用链接', action: '把设计稿拖入常用链接', before: [row('home', '团队首页')], after: [row('home', '团队首页'), { ...pages[0], tag: '已保存' }] },
      },
      {
        id: 'sedentary', title: '提醒自己起来活动一下', need: '专注看网页时，很容易坐太久。',
        steps: ['点击侧栏顶部「＋」，添加久坐提醒小组件。', '在小组件中设置提醒间隔并开始计时。', '收到提醒后起身活动，再按小组件提示继续。'],
        result: '在工作间隙看得到起身提醒。',
        demo: { title: '久坐提醒', action: '计时结束，显示起身提醒', before: [row('timer', '距离下次活动', { tag: '计时中' })], after: [row('timer', '起来活动一下', { tag: '该休息了' })] },
      },
      {
        id: 'appearance', title: '把侧栏调成顺手的样子', need: '想换深色主题、把侧栏放左边，或全屏看视频时收起来。',
        steps: ['在「设置 → 外观与显示」选择主题。', '想换左右位置，点击「打开 Chrome 外观设置」。', '按需要开启「全屏时自动隐藏侧边栏」。'],
        result: '侧栏更适合你的屏幕和使用习惯。',
        note: '侧栏左右位置由 Chrome 管理；网页视频全屏与浏览器窗口全屏是两种情况。', settingsTarget: 'appearance',
        demo: { title: '外观与显示', action: '选择适合自己的主题', before: [row('theme', '主题模式', { tag: '跟随系统' }), row('side', '侧边栏位置', { tag: 'Chrome 设置' })], after: [row('theme', '主题模式', { tag: '深色' }), row('side', '侧边栏位置', { tag: 'Chrome 设置' })] },
      },
    ],
  },
  {
    id: 'labels', title: '标签与自动整理', description: '少做重复分类，让网页更好认。',
    topics: [
      {
        id: 'manual-tags', title: '给单个网页贴个标签', need: '网页标题太长，想一眼认出它是「待处理」还是「参考」。',
        steps: ['把鼠标放到网页行上，点击「手动打标签」。', '输入短名称，选择深浅样式；也可以添加表情。', '确认后，标签会出现在网页名称旁。'],
        result: '重要网页有了醒目的短标记。',
        note: '网页行上的「＋」新建同级页，「复制副本」保留一份新页。标签颜色会跟随工作区。',
        demo: { title: '本周项目', action: '输入标签「待处理」', before: pages, after: [pages[0], { ...pages[1], tag: '待处理' }, pages[2]], kind: 'tag' },
      },
      {
        id: 'domain-tags', title: '统一修改同网站的标签', need: '已经为网站保存过标签，想一次改好这个网站的所有页面。',
        steps: ['进入「设置 → 域名标签」。', '找到已保存的网站，点击「修改标签」。', '保存新名称，回到侧栏查看变化。'],
        result: '同一网站沿用的标签一起更新，不用逐页修改。',
        note: '这里管理已经保存的域名标签。单页手动标签优先，其次是域名标签，最后才是自动规则。', settingsTarget: 'domain-tags',
        demo: { title: '域名标签', action: '把网站标签从「资料」改成「设计」', before: [row('a', '设计稿 A', { tag: '资料' }), row('b', '设计稿 B', { tag: '资料' })], after: [row('a', '设计稿 A', { tag: '设计' }), row('b', '设计稿 B', { tag: '设计' })], kind: 'tag' },
      },
      {
        id: 'auto-tags', title: '符合条件就自动贴标签', need: '希望标题或网址里有某些内容的网页，自动标成一类。',
        steps: ['进入「设置 → 自动打标签规则」。', '添加匹配条件、标签名称，并启用规则。', '把更具体的规则拖到前面，优先匹配。'],
        result: '符合规则的网页自动带上短标签。',
        note: '规则从上到下匹配，命中第一条就停止。贴标签本身不会把网页搬进工作区。', settingsTarget: 'auto-tags',
        demo: { title: '自动打标签', action: '匹配网址中的关键词', before: [row('issue', '问题追踪页面'), pages[2]], after: [row('issue', '问题追踪页面', { tag: '问题' }), pages[2]], kind: 'tag' },
      },
      {
        id: 'smart-organize', title: '让散落的网页自动归组', need: '未分组里堆了很多网页，不想一张张拖。',
        steps: ['在设置中按需要配置自定义分组规则。', '回到侧栏，点击「未分组」旁的「智能整理」。', '检查新分好的工作区，继续手动微调。'],
        result: '优先按规则归组，再把同网站的多个网页放在一起。',
        note: '没有匹配到的网页会留在未分组。已有工作区的整理菜单，还可以按标签、域名或最近活跃重新排序。', settingsTarget: 'organize-rules',
        demo: { title: '未分组', action: '点击「智能整理」', afterTitle: '整理后的工作区', before: pages, after: [row('group', '本周项目', { tag: '工作区' }), { ...pages[0], depth: 1 }, { ...pages[2], depth: 1 }] },
      },
      {
        id: 'ai', title: '让 AI 按内容提出分组', need: '网页来自不同网站，但其实在讲同一件事。',
        steps: ['在设置里的 DeepSeek AI 语义整理中填写 API Key，测试连接。', '在工作区整理菜单选择「AI 语义整理」。', '先检查并调整建议，再应用分组。'],
        result: '按内容关系整理工作区，不只看网站地址。',
        note: '使用 AI 会向 DeepSeek 发送整理所需的网页信息，并可能产生 API 费用；普通整理无需配置 AI。', settingsTarget: 'ai-organize',
        demo: { title: 'AI 分组建议', action: '检查建议，再点击应用', before: pages, after: [row('group', '评审准备', { tag: '分组' }), { ...pages[0], depth: 1 }, { ...pages[2], depth: 1 }, pages[1]] },
      },
    ],
  },
  {
    id: 'protect', title: '归档与恢复', description: '做完先收好，误操作也有路可退。',
    topics: [
      {
        id: 'undo', title: '操作错了，先试撤回', need: '刚刚拖错、改错，想回到上一步。',
        steps: ['查看侧栏顶部「撤回」按钮的提示。', '点击按钮，或按 ⌘Z（Windows 用 Ctrl+Z）。', '撤回后想恢复刚才操作，可点击「重做」。'],
        result: '可撤回的操作退回一步，减少手工重排。',
        note: '只对支持的操作生效；网页里未保存的输入内容不能靠撤回找回。设置页也有独立的撤销与重做。',
        demo: { title: '本周项目', action: '点击「撤回」恢复顺序', before: [pages[2], pages[0], pages[1]], after: pages },
      },
      {
        id: 'archive', title: '做完的项目先归档', need: '项目暂时用不到，但以后还想找回这一组网页。',
        steps: ['在工作区「更多操作」中选择「归档工作区」。', '以后点击侧栏顶部「归档」，进入归档空间。', '找到这份归档，再执行恢复。'],
        result: '暂时收起的项目有地方找，不用一直占着侧栏。',
        demo: { title: '本周项目', action: '归档工作区', afterTitle: '归档空间', before: pages, after: [row('archive', '本周项目', { tag: '已归档' })], kind: 'restore' },
      },
      {
        id: 'dissolve', title: '不需要分组了，就解散', need: '只想去掉工作区，也可能连里面的网页一起关掉。',
        steps: ['在工作区「更多操作」中选择「解散工作区」。', '选择保留网页，或同时关闭网页。', '检查确认框里的说明，再确认解散。'],
        result: '保留网页时，它们回到未分组；工作区本身会删除。',
        note: '工作区待办也会清空。以后还要继续的项目，更适合先归档。',
        demo: { title: '本周项目', action: '选择「删除并保留标签」', afterTitle: '未分组', before: pages.map(p => ({ ...p, depth: 1 })), after: pages },
      },
      {
        id: 'snapshots', title: '从快照找回之前的工作区', need: '想找回更早的网页分组，或在大整理前留一份记录。',
        steps: ['打开「设置 → 自动快照与恢复」，需要时点击「立即快照」。', '选择一份记录，点击「预览与恢复」。', '勾选需要的内容，再确认恢复。'],
        result: '新建「恢复副本」工作区，当前工作区仍然保留。',
        note: '快照只存在当前浏览器，有保留期限；恢复重新打开网址，不包含网页表单或登录状态。', settingsTarget: 'snapshots',
        demo: { title: '快照预览', action: '选中工作区，恢复副本', afterTitle: '侧栏', before: [row('snapshot', '之前保存的「本周项目」', { tag: '快照' })], after: [row('original', '本周项目', { tag: '当前' }), row('snapshot', '本周项目 · 恢复副本', { tag: '已恢复' })], kind: 'restore' },
      },
      {
        id: 'backup', title: '导出一份备份到电脑', need: '换电脑、换浏览器，或想在浏览器外再保存一份数据。',
        steps: ['进入「设置 → 本地数据备份」。', '点击「导出 JSON」，保存下载的文件。', '需要恢复时，点击「导入 JSON」并选择备份文件。'],
        result: '电脑里多一份可保存、可迁移的数据文件。',
        note: '自动快照留在浏览器里；导出的文件由你保管。导入前先导出当前数据，避免误覆盖。', settingsTarget: 'backup',
        demo: { title: '本地数据备份', action: '点击「导出 JSON」', before: [row('data', '工作区、待办、归档与规则')], after: [row('data', '工作区、待办、归档与规则'), row('file', 'TabSpace 备份文件', { tag: '已导出' })], kind: 'restore' },
      },
    ],
  },
];
