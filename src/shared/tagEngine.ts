import type { SmartGroupRule, TagBadge, TagRule } from './types';

export const LEGACY_ONES_ISSUE_URL_PATTERN = 'ones\\.cn/.*issue/';
export const ONES_ISSUE_URL_PATTERN = 'ones\\.cn/(?!.*[?&]isHideDialog=1(?:[&#]|$)).*issue/';
export const ONES_ISSUE_TYPE_DOM_SELECTOR = '.base-task-detail-form a[href*="issueTypeUUID="]';

export const TAG_RULE_CATALOG_VERSION = 1;

// Anchor the host so a domain in a path, query, or lookalike hostname cannot match.
function sitePattern(domains: string[], path = '(?:[/?#]|$)'): string {
  const hosts = domains.map((domain) => domain.replace(/\./g, '\\.')).join('|');
  return `^https?://(?:[a-z\\d-]+\\.)*(?:${hosts})(?::\\d+)?${path}`;
}

const GITHUB_URL = sitePattern(['github.com'], '');
const GITLAB_URL = '^https?://(?:[a-z\\d-]+\\.)*gitlab(?:\\.[a-z\\d-]+)+(?::\\d+)?';
const OFFICE_URL = sitePattern(['feishu.cn', 'larksuite.com'], '');
const GOOGLE_DOCS_URL = sitePattern(['docs.google.com'], '');

function preset(id: string, name: string, urlPattern: string): TagRule {
  return { id: `rule-${id}`, name, tone: 'soft', enabled: false, enableSmartGroup: false, urlPattern };
}

export const ADDITIONAL_TAG_RULES: TagRule[] = [
  // Specific pages precede both the category presets and the legacy site fallbacks.
  preset('github-pr', 'PR', `${GITHUB_URL}/[^/?#]+/[^/?#]+/pull(?:s|/[0-9]+)(?:[/?#]|$)`),
  preset('gitlab-mr', 'MR', `${GITLAB_URL}/[^?#]+/-/merge_requests(?:[/?#]|$)`),
  preset('code-issue', 'Issue', `(?:${GITHUB_URL}/[^/?#]+/[^/?#]+/issues(?:[/?#]|$)|${GITLAB_URL}/[^?#]+/-/issues(?:[/?#]|$))`),
  preset('code-release', '代码发布', `(?:${GITHUB_URL}/[^/?#]+/[^/?#]+/(?:releases|tags)(?:[/?#]|$)|${GITLAB_URL}/[^?#]+/-/(?:releases|tags)(?:[/?#]|$))`),
  preset('code-ci', 'CI', `(?:${GITHUB_URL}/[^/?#]+/[^/?#]+/actions(?:[/?#]|$)|${GITLAB_URL}/[^?#]+/-/(?:pipelines|jobs)(?:[/?#]|$))`),
  preset('figjam', '白板', sitePattern(['figma.com'], '/board(?:[/?#]|$)')),
  preset('creator-studio', '创作后台', `(?:${sitePattern(['member.bilibili.com'])}|${sitePattern(['studio.youtube.com'])})`),
  preset('office-sheets', '表格', `(?:${GOOGLE_DOCS_URL}/spreadsheets(?:[/?#]|$)|${OFFICE_URL}/(?:sheets|base)(?:[/?#]|$)|${sitePattern(['docs.qq.com'], '/(?:sheet|smartsheet)(?:[/?#]|$)')})`),
  preset('office-slides', '演示文稿', `(?:${GOOGLE_DOCS_URL}/presentation(?:[/?#]|$)|${OFFICE_URL}/slides(?:[/?#]|$)|${sitePattern(['docs.qq.com'], '/slide(?:[/?#]|$)')})`),
  preset('office-calendar', '日历', `(?:${sitePattern(['calendar.google.com', 'calendar.feishu.cn', 'calendar.larksuite.com'])}|${OFFICE_URL}/calendar(?:[/?#]|$))`),
  preset('office-document', '文档', `(?:${GOOGLE_DOCS_URL}/document(?:[/?#]|$)|${OFFICE_URL}/(?:docx?|docs)(?:[/?#]|$)|${sitePattern(['docs.qq.com'], '/doc(?:[/?#]|$)')})`),
  preset('ai-chat', 'AI 对话', sitePattern([
    'chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com',
    'chat.deepseek.com', 'doubao.com', 'kimi.com', 'kimi.moonshot.cn',
    'tongyi.aliyun.com', 'qianwen.com', 'qwen.ai', 'yuanbao.tencent.com',
  ])),
  preset('ai-creation', 'AI 创作', sitePattern([
    'jimeng.jianying.com', 'klingai.com', 'klingai.kuaishou.com',
    'midjourney.com', 'runwayml.com', 'suno.com', 'suno.ai',
  ])),
  preset('tech-docs', '技术文档', sitePattern([
    'developer.mozilla.org', 'react.dev', 'reactjs.org', 'vuejs.org',
    'typescriptlang.org', 'nodejs.org', 'nextjs.org', 'nuxt.com', 'vite.dev',
    'vitejs.dev', 'tailwindcss.com', 'docs.python.org', 'docs.github.com',
    'docs.gitlab.com', 'developer.chrome.com', 'developers.google.com',
    'platform.openai.com', 'developers.openai.com', 'docs.anthropic.com',
  ])),
  preset('tech-community', '技术社区', sitePattern([
    'juejin.cn', 'csdn.net', 'cnblogs.com', 'stackoverflow.com',
    'segmentfault.com', 'v2ex.com',
  ])),
  preset('model-resources', '模型资源', sitePattern(['huggingface.co', 'modelscope.cn', 'civitai.com'])),
  preset('deployment', '软件部署', sitePattern(['vercel.com', 'app.netlify.com', 'dash.cloudflare.com'])),
  preset('cloud-services', '云服务', sitePattern([
    'aliyun.com', 'cloud.tencent.com', 'aws.amazon.com', 'console.aws.amazon.com',
    'cloud.google.com', 'console.cloud.google.com',
  ])),
  preset('online-docs', '在线文档', `(?:${sitePattern(['notion.so', 'notion.site', 'yuque.com', 'shimo.im', 'docs.qq.com'])}|${OFFICE_URL}/(?:wiki|drive)(?:[/?#]|$)|${GOOGLE_DOCS_URL}(?:[/?#]|$))`),
  preset('project-management', '项目管理', sitePattern([
    'atlassian.net', 'jira.atlassian.com', 'linear.app', 'trello.com',
    'asana.com', 'teambition.com',
  ])),
  preset('design-tools', '设计工具', sitePattern([
    'canva.com', 'canva.cn', 'gaoding.com', 'js.design', 'mastergo.com', 'processon.com',
  ])),
  preset('design-inspiration', '设计灵感', sitePattern([
    'dribbble.com', 'behance.net', 'zcool.com.cn', 'huaban.com', 'pinterest.com',
  ])),
  preset('image-assets', '图片素材', sitePattern([
    'unsplash.com', 'pexels.com', 'pixabay.com', 'iconfont.cn', 'iconpark.oceanengine.com',
  ])),
  preset('video', '视频', `(?:${sitePattern(['youtube.com', 'youtu.be', 'douyin.com', 'kuaishou.com', 'youku.com', 'iqiyi.com'])}|${sitePattern(['v.qq.com'])})`),
  preset('music-podcasts', '音乐播客', sitePattern([
    'music.163.com', 'y.qq.com', 'spotify.com', 'xiaoyuzhoufm.com', 'ximalaya.com',
  ])),
  preset('social-community', '社交社区', sitePattern([
    'xiaohongshu.com', 'weibo.com', 'weibo.cn', 'x.com', 'twitter.com', 'reddit.com', 'douban.com',
  ])),
  preset('qa-encyclopedia', '问答百科', sitePattern(['zhihu.com', 'quora.com', 'baike.baidu.com', 'wikipedia.org'])),
  preset('news', '新闻资讯', sitePattern(['36kr.com', 'huxiu.com', 'sspai.com', 'ithome.com', 'thepaper.cn'])),
  preset('search', '搜索', `(?:${sitePattern(['baidu.com'], '/s(?:[/?#]|$)')}|${sitePattern(['google.com', 'google.com.hk', 'google.com.tw', 'google.co.jp', 'google.co.uk', 'google.de', 'google.fr', 'google.com.sg', 'google.co.in', 'bing.com'], '/search(?:[/?#]|$)')}|${sitePattern(['sogou.com'], '/web(?:[/?#]|$)')})`),
  preset('shopping', '购物', sitePattern([
    'taobao.com', 'tmall.com', 'jd.com', 'pinduoduo.com', 'yangkeduo.com',
    'amazon.com', 'amazon.cn', 'amazon.co.jp', 'amazon.co.uk', 'amazon.de', 'goofish.com',
  ])),
  preset('email', '邮箱', sitePattern(['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'mail.qq.com', 'mail.163.com'])),
  preset('learning', '学习课程', sitePattern(['coursera.org', 'udemy.com', 'icourse163.org', 'xuetangx.com'])),
  preset('jobs', '招聘求职', `(?:${sitePattern(['zhipin.com', 'zhaopin.com', '51job.com', 'lagou.com'])}|${sitePattern(['linkedin.com'], '/jobs(?:[/?#]|$)')})`),
  preset('travel-maps', '地图出行', `(?:${sitePattern(['amap.com', 'map.baidu.com', 'maps.google.com', '12306.cn', 'ctrip.com', 'qunar.com'])}|${sitePattern(['google.com'], '/maps(?:[/?#]|$)')})`),
];

export const DEFAULT_TAG_RULES: TagRule[] = [
  {
    id: 'rule-ones-bug',
    name: 'ones-缺陷',
    tone: 'deep',
    enabled: false,
    urlPattern: ONES_ISSUE_URL_PATTERN,
    domSelector: ONES_ISSUE_TYPE_DOM_SELECTOR,
    domTextPattern: '(缺陷|Bug|BUG)',
  },
  {
    id: 'rule-ones-subtask',
    name: 'ones-子任务',
    tone: 'medium',
    enabled: false,
    urlPattern: ONES_ISSUE_URL_PATTERN,
    domSelector: ONES_ISSUE_TYPE_DOM_SELECTOR,
    domTextPattern: '(子任务|Sub-?task)',
  },
  {
    id: 'rule-ones-req',
    name: 'ones-需求',
    tone: 'medium',
    enabled: false,
    urlPattern: ONES_ISSUE_URL_PATTERN,
    domSelector: ONES_ISSUE_TYPE_DOM_SELECTOR,
    domTextPattern: '(需求|任务|故事|Story|Task)',
  },
  {
    id: 'rule-ones-general',
    name: 'ONES',
    tone: 'soft',
    enabled: false,
    urlPattern: 'ones\\.cn',
    domSelector: '',
    domTextPattern: '',
  },
  ...ADDITIONAL_TAG_RULES,
  {
    id: 'rule-figma',
    name: '设计稿',
    tone: 'soft',
    enabled: true,
    urlPattern: 'figma\\.com/(design|file|proto|board)',
    domSelector: '',
    domTextPattern: '',
  },
  {
    id: 'rule-gitlab',
    name: '代码',
    tone: 'medium',
    enabled: true,
    urlPattern: `(?:${sitePattern(['github.com'])}|${GITLAB_URL}(?:[/?#]|$))`,
    domSelector: '',
    domTextPattern: '',
  },
  {
    id: 'rule-bilibili',
    name: '哔哩哔哩',
    tone: 'subtle',
    enabled: true,
    urlPattern: 'bilibili\\.com',
    domSelector: '',
    domTextPattern: '',
  },
];

export const DEFAULT_SMART_GROUP_RULES: SmartGroupRule[] = [
  {
    id: 'sg-ones',
    name: 'ONES',
    enabled: true,
    tagRuleIds: ['rule-ones-bug', 'rule-ones-subtask', 'rule-ones-req', 'rule-ones-general'],
  },
  {
    id: 'sg-figma',
    name: '设计稿',
    enabled: true,
    tagRuleIds: ['rule-figma'],
  },
  {
    id: 'sg-code',
    name: '代码仓库',
    enabled: true,
    tagRuleIds: ['rule-gitlab'],
  },
  {
    id: 'sg-bilibili',
    name: '哔哩哔哩',
    enabled: true,
    tagRuleIds: ['rule-bilibili'],
  },
];

export function deriveSmartGroupRulesFromTagRules(rules: TagRule[]): SmartGroupRule[] {
  const buckets = new Map<string, SmartGroupRule>();
  for (const rule of rules) {
    if (rule.enableSmartGroup === false) continue;
    const groupName = (rule.smartGroupName || rule.name).trim();
    if (!groupName) continue;
    const existing = buckets.get(groupName);
    if (existing) {
      if (!existing.tagRuleIds.includes(rule.id)) {
        existing.tagRuleIds.push(rule.id);
      }
    } else {
      buckets.set(groupName, {
        id: `sg_${buckets.size + 1}_${rule.id}`,
        name: groupName,
        enabled: true,
        tagRuleIds: [rule.id],
      });
    }
  }
  return Array.from(buckets.values());
}

function testPattern(pattern: string | undefined, value: string): boolean {
  if (!pattern || !pattern.trim()) return true;
  try {
    return new RegExp(pattern, 'i').test(value);
  } catch {
    return value.toLowerCase().includes(pattern.toLowerCase());
  }
}

export function ruleNeedsDomCheck(rule: TagRule): boolean {
  return Boolean(rule.enabled && rule.domTextPattern && rule.domTextPattern.trim());
}

/**
 * Evaluate URL + title rules synchronously.
 * Rules that require DOM checks are skipped here unless `domMatches` is provided.
 */
export function evaluateTagRules(
  url: string,
  title: string,
  rules: TagRule[],
  domMatchedRuleIds?: Set<string>
): TagBadge | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;

    if (ruleNeedsDomCheck(rule)) {
      if (!domMatchedRuleIds || !domMatchedRuleIds.has(rule.id)) {
        continue;
      }
    }

    return {
      label: rule.name,
      tone: rule.tone,
      ruleId: rule.id,
    };
  }
  return null;
}

/**
 * Return enabled DOM rules whose URL & title already match, so we only query
 * the content script when needed.
 */
export function getCandidateDomRules(
  url: string,
  title: string,
  rules: TagRule[]
): Array<{ id: string; domSelector?: string; domTextPattern: string }> {
  const candidates: Array<{ id: string; domSelector?: string; domTextPattern: string }> = [];
  for (const rule of rules) {
    if (!ruleNeedsDomCheck(rule)) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;
    candidates.push({
      id: rule.id,
      domSelector: rule.domSelector,
      domTextPattern: rule.domTextPattern!,
    });
  }
  return candidates;
}

export function getEffectiveTag(tab: {
  manualTag: TagBadge | null;
  autoTag: TagBadge | null;
  domainTag?: TagBadge | null;
}): TagBadge | null {
  return tab.manualTag ?? tab.domainTag ?? tab.autoTag;
}
