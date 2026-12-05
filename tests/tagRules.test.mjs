import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './tagEngine'; export * from './storage';",
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const api = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const enabledRules = api.DEFAULT_TAG_RULES.map((rule) => ({ ...rule, enabled: true }));
const label = (url, rules = enabledRules) => api.evaluateTagRules(url, '', rules)?.label ?? null;

// Exercise real website URLs against the complete ordered catalog, including overlaps.
const cases = {
  PR: ['https://github.com/vuejs/core/pull/123', 'https://github.com/vuejs/core/pulls'],
  MR: ['https://gitlab.com/team/repo/-/merge_requests/2', 'https://gitlab.company.test/team/sub/repo/-/merge_requests'],
  Issue: ['https://github.com/vuejs/core/issues/1', 'https://gitlab.company.test/team/repo/-/issues/3'],
  '代码发布': ['https://github.com/vuejs/core/releases/tag/v1', 'https://gitlab.com/team/repo/-/releases'],
  CI: ['https://github.com/vuejs/core/actions/runs/1', 'https://gitlab.company.test/team/repo/-/pipelines/3', 'https://gitlab.com/team/repo/-/jobs/2'],
  '白板': ['https://www.figma.com/board/abc/demo'],
  '创作后台': ['https://member.bilibili.com/platform/home', 'https://studio.youtube.com/channel/abc'],
  '表格': ['https://docs.google.com/spreadsheets/d/abc/edit', 'https://team.feishu.cn/sheets/abc', 'https://team.feishu.cn/base/abc', 'https://docs.qq.com/sheet/abc'],
  '演示文稿': ['https://docs.google.com/presentation/d/abc', 'https://team.feishu.cn/slides/abc', 'https://docs.qq.com/slide/abc'],
  '日历': ['https://calendar.google.com/calendar/u/0/r', 'https://calendar.feishu.cn/', 'https://team.larksuite.com/calendar/week'],
  '文档': ['https://docs.google.com/document/d/abc/edit', 'https://team.feishu.cn/docx/abc', 'https://team.larksuite.com/docs/abc', 'https://docs.qq.com/doc/abc'],
  'AI 对话': ['https://chatgpt.com/c/abc', 'https://chat.openai.com/', 'https://claude.ai/new', 'https://gemini.google.com/app', 'https://chat.deepseek.com/', 'https://www.doubao.com/chat/', 'https://www.kimi.com/', 'https://kimi.moonshot.cn/', 'https://tongyi.aliyun.com/qianwen/', 'https://www.qianwen.com/', 'https://chat.qwen.ai/', 'https://yuanbao.tencent.com/'],
  'AI 创作': ['https://jimeng.jianying.com/ai-tool/home', 'https://app.klingai.com/', 'https://klingai.kuaishou.com/', 'https://www.midjourney.com/', 'https://app.runwayml.com/', 'https://suno.com/'],
  '技术文档': ['https://developer.mozilla.org/zh-CN/docs/Web', 'https://react.dev/learn', 'https://cn.vuejs.org/guide/', 'https://www.typescriptlang.org/docs/', 'https://nodejs.org/docs/', 'https://docs.github.com/en', 'https://docs.gitlab.com/ci/', 'https://developers.openai.com/'],
  '技术社区': ['https://juejin.cn/post/123', 'https://blog.csdn.net/a/article/details/123', 'https://www.cnblogs.com/', 'https://stackoverflow.com/questions/123', 'https://segmentfault.com/q/1', 'https://www.v2ex.com/t/123'],
  '模型资源': ['https://huggingface.co/models', 'https://modelscope.cn/models', 'https://civitai.com/models/1'],
  '软件部署': ['https://vercel.com/dashboard', 'https://app.netlify.com/teams/demo', 'https://dash.cloudflare.com/account'],
  '云服务': ['https://ecs.console.aliyun.com/', 'https://console.cloud.tencent.com/', 'https://aws.amazon.com/', 'https://us-east-1.console.aws.amazon.com/', 'https://console.cloud.google.com/'],
  '在线文档': ['https://www.notion.so/abc', 'https://demo.notion.site/abc', 'https://www.yuque.com/team/page', 'https://shimo.im/docs/abc', 'https://docs.qq.com/desktop/', 'https://team.feishu.cn/wiki/abc', 'https://team.larksuite.com/drive/home', 'https://docs.google.com/'],
  '项目管理': ['https://team.atlassian.net/jira/software/projects/TEST', 'https://linear.app/team', 'https://trello.com/b/abc', 'https://app.asana.com/', 'https://www.teambition.com/'],
  '设计工具': ['https://www.canva.com/', 'https://www.gaoding.com/', 'https://js.design/', 'https://mastergo.com/', 'https://www.processon.com/'],
  '设计灵感': ['https://dribbble.com/shots/1', 'https://www.behance.net/', 'https://www.zcool.com.cn/', 'https://huaban.com/', 'https://www.pinterest.com/'],
  '图片素材': ['https://unsplash.com/', 'https://www.pexels.com/', 'https://pixabay.com/', 'https://www.iconfont.cn/', 'https://iconpark.oceanengine.com/'],
  '视频': ['https://www.youtube.com/watch?v=1', 'https://youtu.be/abc', 'https://www.douyin.com/', 'https://www.kuaishou.com/', 'https://v.qq.com/x/cover/abc', 'https://www.youku.com/', 'https://www.iqiyi.com/'],
  '音乐播客': ['https://music.163.com/#/song?id=1', 'https://y.qq.com/', 'https://open.spotify.com/album/abc', 'https://www.xiaoyuzhoufm.com/', 'https://www.ximalaya.com/'],
  '社交社区': ['https://www.xiaohongshu.com/explore/abc', 'https://weibo.com/', 'https://x.com/home', 'https://www.reddit.com/', 'https://www.douban.com/'],
  '问答百科': ['https://www.zhihu.com/question/1', 'https://www.quora.com/', 'https://baike.baidu.com/item/abc', 'https://zh.wikipedia.org/wiki/abc'],
  '新闻资讯': ['https://36kr.com/p/1', 'https://www.huxiu.com/', 'https://sspai.com/', 'https://www.ithome.com/', 'https://www.thepaper.cn/'],
  '搜索': ['https://www.baidu.com/s?wd=hello', 'https://www.google.com/search?q=hello', 'https://www.google.com.hk/search?q=hello', 'https://cn.bing.com/search?q=hello', 'https://www.sogou.com/web?query=hello'],
  '购物': ['https://item.taobao.com/item.htm?id=1', 'https://detail.tmall.com/', 'https://item.jd.com/1.html', 'https://mobile.yangkeduo.com/', 'https://www.pinduoduo.com/', 'https://www.amazon.com/', 'https://www.goofish.com/'],
  '邮箱': ['https://mail.google.com/mail/u/0/', 'https://outlook.live.com/mail/0/', 'https://outlook.office.com/', 'https://mail.qq.com/', 'https://mail.163.com/'],
  '学习课程': ['https://www.coursera.org/', 'https://www.udemy.com/', 'https://www.icourse163.org/', 'https://www.xuetangx.com/'],
  '招聘求职': ['https://www.zhipin.com/', 'https://www.zhaopin.com/', 'https://www.51job.com/', 'https://www.lagou.com/', 'https://www.linkedin.com/jobs/view/1'],
  '地图出行': ['https://www.amap.com/', 'https://map.baidu.com/', 'https://maps.google.com/', 'https://www.google.com/maps/place/abc', 'https://www.12306.cn/', 'https://www.ctrip.com/', 'https://www.qunar.com/'],
};
for (const [expected, urls] of Object.entries(cases)) {
  test(`catalog identifies ${expected} pages`, () => {
    for (const url of urls) assert.equal(label(url), expected, url);
  });
}

test('all new presets and ONES start disabled; existing site defaults remain enabled', () => {
  const settings = api.createDefaultSettings();
  assert.equal(settings.smartGroupEnabled, false);
  assert.deepEqual(settings.smartGroupRules, api.DEFAULT_SMART_GROUP_RULES);
  assert.ok(api.ADDITIONAL_TAG_RULES.every((rule) => rule.enabled === false));
  assert.deepEqual(settings.tagRules.filter((rule) => rule.enabled).map((rule) => rule.id), ['rule-figma', 'rule-gitlab', 'rule-bilibili']);
  assert.equal(new Set(settings.tagRules.map((rule) => rule.id)).size, settings.tagRules.length);
  for (const rule of settings.tagRules) assert.doesNotThrow(() => new RegExp(rule.urlPattern, 'i'), rule.id);
  for (const url of ['https://chatgpt.com/', 'https://ones.cn/team/issue/1']) {
    assert.equal(label(url, settings.tagRules), null);
    assert.deepEqual(api.getCandidateDomRules(url, '', settings.tagRules), []);
  }
  const derived = api.deriveSmartGroupRulesFromTagRules(settings.tagRules);
  assert.ok(derived.every((group) => group.tagRuleIds.every((id) => !api.ADDITIONAL_TAG_RULES.some((rule) => rule.id === id))));
});

test('a preset only participates while enabled and specific rules fall back when disabled', () => {
  const rules = api.createDefaultSettings().tagRules;
  const ai = rules.find((rule) => rule.id === 'rule-ai-chat');
  ai.enabled = true;
  assert.equal(label('https://chatgpt.com/', rules), 'AI 对话');
  ai.enabled = false;
  assert.equal(label('https://chatgpt.com/', rules), null);
  const pr = rules.find((rule) => rule.id === 'rule-github-pr');
  pr.enabled = true;
  assert.equal(label(cases.PR[0], rules), 'PR');
  pr.enabled = false;
  assert.equal(label(cases.PR[0], rules), '代码');
  assert.equal(api.getEffectiveTag({ manualTag: { label: '自定义', tone: 'soft' }, autoTag: { label: '代码', tone: 'soft' } }).label, '自定义');
});

test('new presets reject unrelated URLs, domain strings in queries, and lookalike domains', () => {
  const rules = api.ADDITIONAL_TAG_RULES.map((rule) => ({ ...rule, enabled: true }));
  for (const url of [
    'https://example.com/chatgpt.com/', 'https://example.com/?url=https://chatgpt.com/',
    'https://chatgpt.com.evil.test/', 'https://notchatgpt.com/', 'https://chatgpt.com@evil.test/',
    'https://www.google.com/', 'https://www.linkedin.com/in/person/', 'https://www.baidu.com/something',
    'https://example.com/#https://github.com/a/b/pull/1', 'https://team.feishu.cn.evil.test/docx/1',
    'file:///chatgpt.com/', 'chrome://settings/',
  ]) assert.equal(label(url, rules), null, url);
  assert.equal(label('HTTPS://CHATGPT.COM:443/?q=1', rules), 'AI 对话');
});

function legacySettings() {
  const settings = api.createDefaultSettings();
  delete settings.tagRuleCatalogVersion;
  const newIds = new Set(api.ADDITIONAL_TAG_RULES.map((rule) => rule.id));
  settings.tagRules = settings.tagRules.filter((rule) => !newIds.has(rule.id)).map((rule) => ({ ...rule, enabled: true }));
  settings.tagRules.unshift({ id: 'custom', name: '我的规则', tone: 'deep', enabled: false, urlPattern: '^https://example.com/' });
  settings.tagRules.find((rule) => rule.id === 'rule-gitlab').name = '我的代码';
  return settings;
}

test('legacy migration adds disabled presets once, disables built-in ONES, and preserves custom data', () => {
  const saved = legacySettings();
  const snapshot = structuredClone(saved);
  const next = api.migrateSettings(saved);
  assert.deepEqual(saved, snapshot);
  assert.equal(next.tagRules.length, saved.tagRules.length + api.ADDITIONAL_TAG_RULES.length);
  assert.ok(next.tagRules.filter((rule) => rule.id.startsWith('rule-ones-')).every((rule) => !rule.enabled));
  assert.ok(next.tagRules.filter((rule) => api.ADDITIONAL_TAG_RULES.some((preset) => preset.id === rule.id)).every((rule) => !rule.enabled));
  assert.equal(next.tagRules[0].id, 'custom');
  assert.equal(next.tagRules.find((rule) => rule.id === 'rule-gitlab').name, '我的代码');
  assert.deepEqual(next.smartGroupRules, saved.smartGroupRules);
  assert.equal(next.smartGroupEnabled, saved.smartGroupEnabled);
  assert.equal(next.tagRuleCatalogVersion, api.TAG_RULE_CATALOG_VERSION);
  const migratedEnabled = next.tagRules.map((rule) => ({ ...rule, enabled: true }));
  assert.equal(label(cases.PR[0], migratedEnabled), 'PR');
  assert.equal(label(cases['创作后台'][0], migratedEnabled), '创作后台');
});

test('subsequent loads preserve enabling, edits, deletion, and order without duplicate presets', async () => {
  const settings = api.migrateSettings(legacySettings());
  settings.tagRules.find((rule) => rule.id === 'rule-ai-chat').enabled = true;
  settings.tagRules.find((rule) => rule.id === 'rule-ones-general').enabled = true;
  settings.tagRules = settings.tagRules.filter((rule) => !['rule-news', 'rule-ones-subtask'].includes(rule.id));
  settings.tagRules.reverse();
  let saved = { settings };
  globalThis.chrome = { storage: { local: {
    get: async () => ({ [api.STORAGE_KEY]: structuredClone(saved) }),
    set: async (data) => { saved = structuredClone(data[api.STORAGE_KEY]); },
  } } };
  try {
    for (let i = 0; i < 2; i++) {
      const state = await api.loadAppState();
      assert.deepEqual(state.settings.tagRules, settings.tagRules);
      await api.saveAppState(state);
    }
    assert.equal(api.createDefaultSettings().tagRules.find((rule) => rule.id === 'rule-ai-chat').enabled, false);
  } finally { delete globalThis.chrome; }
});

test('old ONES subtask and group migration still work and do not enable grouping for new presets', () => {
  const saved = legacySettings();
  saved.tagRules = saved.tagRules.filter((rule) => rule.id !== 'rule-ones-subtask');
  saved.smartGroupRules = saved.smartGroupRules.map((rule) => ({ ...rule, tagRuleIds: rule.tagRuleIds.filter((id) => id !== 'rule-ones-subtask') }));
  const settings = api.migrateSettings(saved);
  assert.equal(settings.tagRules.find((rule) => rule.id === 'rule-ones-subtask').enabled, false);
  assert.ok(settings.smartGroupRules.find((rule) => rule.id === 'sg-ones').tagRuleIds.includes('rule-ones-subtask'));
  delete saved.smartGroupRules;
  const derived = api.migrateSettings(saved);
  assert.ok(derived.smartGroupRules.every((group) => group.tagRuleIds.every((id) => !api.ADDITIONAL_TAG_RULES.some((rule) => rule.id === id))));
});
