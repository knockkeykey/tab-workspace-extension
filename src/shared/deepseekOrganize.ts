import type { AiOrganizeSection, TabNode } from './types';
import { getEffectiveTag } from './tagEngine';
import { getDomainLabel, isTrackableUrl } from './url';

export const DEEPSEEK_API_BASE = 'https://api.deepseek.com';
export const DEEPSEEK_MODEL = 'deepseek-chat';

export interface SanitizedAiTabInput {
  tabId: number;
  title: string;
  site: string;
  tag?: string;
  heading?: string;
  children?: string[];
}

export interface AiOrganizeContext {
  workspaceName: string;
  todos?: string[];
  customGroups?: string[];
  manualDividers?: string[];
}

/**
 * Strictly sanitize tab URL before sending to DeepSeek:
 * - Preserves host + up to 3 meaningful path segments.
 * - Preserves safe SPA hash routes (`#/...`) with query params stripped (e.g. ONES issue IDs).
 * - Never sends query parameters, fragments, or tokens.
 */
export function sanitizeUrlForAi(rawUrl: string): string {
  if (!isTrackableUrl(rawUrl)) return '';
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const pathSegments = u.pathname
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3)
      .map((seg) => (seg.length > 36 ? seg.slice(0, 36) : seg));

    let spaRoute = '';
    if (u.hash.startsWith('#/') || u.hash.startsWith('#!/')) {
      const hashPath = u.hash.replace(/^#!?/, '').split('?')[0];
      const hashSegs = hashPath
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
        .filter((seg) => !/^[a-f0-9]{16,}$/i.test(seg))
        .slice(-3)
        .map((seg) => (seg.length > 36 ? seg.slice(0, 36) : seg));
      if (hashSegs.length > 0) {
        spaRoute = `#/${hashSegs.join('/')}`;
      }
    }

    const base = pathSegments.length > 0 ? `${host}/${pathSegments.join('/')}` : host;
    return spaRoute ? `${base}${spaRoute}` : base;
  } catch {
    return getDomainLabel(rawUrl);
  }
}

export function sanitizePageHeading(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
  return clean || undefined;
}

export interface AiRootTabSource {
  node: TabNode;
  descendants?: TabNode[];
  heading?: string;
}

export function buildSanitizedAiPayload(
  rootTabs: Array<TabNode | AiRootTabSource>,
): SanitizedAiTabInput[] {
  return rootTabs.map((entry) => {
    const node = 'node' in entry ? entry.node : entry;
    const descendants = 'node' in entry ? entry.descendants ?? [] : [];
    const heading = 'node' in entry ? sanitizePageHeading(entry.heading) : undefined;

    const tag = getEffectiveTag(node)?.label?.trim();
    const title = (node.title || '').trim().slice(0, 120) || '未命名标签';
    const item: SanitizedAiTabInput = {
      tabId: node.tabId,
      title,
      site: sanitizeUrlForAi(node.url),
    };
    if (tag) item.tag = tag;
    if (heading && heading.toLowerCase() !== title.toLowerCase()) {
      item.heading = heading;
    }

    if (descendants.length > 0) {
      const childSummaries: string[] = [];
      const seen = new Set<string>();
      for (const child of descendants) {
        const childTag = getEffectiveTag(child)?.label?.trim();
        const childTitle = (child.title || '').trim().slice(0, 48);
        const childSite = getDomainLabel(child.url);
        const summary = [childTag ? `[${childTag}]` : '', childTitle || childSite]
          .filter(Boolean)
          .join(' ')
          .trim();
        if (summary && !seen.has(summary)) {
          seen.add(summary);
          childSummaries.push(summary);
          if (childSummaries.length >= 5) break;
        }
      }
      if (childSummaries.length > 0) {
        item.children = childSummaries;
      }
    }

    return item;
  });
}

/**
 * Reconcile model JSON response against the actual input tabIds.
 * Guarantees every input tabId appears exactly once and no fabricated IDs enter.
 */
export function reconcileAiSections(
  rawContent: string,
  expectedTabIds: number[],
): AiOrganizeSection[] {
  const cleaned = rawContent
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as {
    sections?: Array<{ title?: unknown; tabIds?: unknown }>;
  };

  if (!parsed || !Array.isArray(parsed.sections)) {
    throw new Error('AI 返回格式缺少 sections 数组');
  }

  const expectedSet = new Set(expectedTabIds);
  const seen = new Set<number>();
  const result: AiOrganizeSection[] = [];

  for (const sec of parsed.sections) {
    const title = typeof sec.title === 'string' && sec.title.trim()
      ? sec.title.trim().slice(0, 24)
      : '未命名分组';
    const ids: number[] = [];
    if (Array.isArray(sec.tabIds)) {
      for (const raw of sec.tabIds) {
        const id = Number(raw);
        if (Number.isFinite(id) && expectedSet.has(id) && !seen.has(id)) {
          seen.add(id);
          ids.push(id);
        }
      }
    }
    if (ids.length > 0) {
      result.push({ title, tabIds: ids });
    }
  }

  const missing = expectedTabIds.filter((id) => !seen.has(id));
  if (missing.length > 0) {
    result.push({ title: '其他', tabIds: missing });
  }

  return result;
}

export async function requestDeepSeekOrganize(
  apiKey: string,
  contextOrName: string | AiOrganizeContext,
  items: SanitizedAiTabInput[],
  fetchImpl: typeof fetch = fetch,
): Promise<AiOrganizeSection[]> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('尚未配置 DeepSeek API Key');
  }
  if (items.length < 2) {
    throw new Error('当前工作区至少需要 2 个根级标签才能进行 AI 整理');
  }

  const context: AiOrganizeContext =
    typeof contextOrName === 'string' ? { workspaceName: contextOrName } : contextOrName;

  const systemPrompt = [
    '你是浏览器工作区标签整理助手。请根据用户提供的标签标题、页面主标题(heading)、站点路径(site)、已有标签(tag)、子树摘要(children)以及工作区上下文锚点(todos/customGroups/manualDividers)，将标签划分为 2~6 个清晰实用的小节。',
    '核心分组原则（按优先级）：',
    '1. 锚点优先：如果提供了 customGroups、manualDividers 或未完成 todos，优先把明显属于这些任务/分组的标签归入对应主题。',
    '2. 任务/业务主题优先于平台工具：尽量把同一业务/需求下的跨站标签聚到一起（例如同一个功能的需求单 + 原型/设计稿 + 接口文档 + 代码/本地调试页），不要机械地只按域名或工具平台拆散。',
    '3. 善用 heading 和 children：当 title 很泛（如 localhost、项目管理）时，结合 heading（页面主标题）和 children（子标签摘要）判断真实主题。',
    '4. 实在看不出业务关联的零散标签，再按工作形态（如代码调试、文档参考、工具账号）归类，极少数无关项放进「其他」。',
    '5. 每个小节标题简短直观（2~10 个字），优先使用中文，不要带数字计数。',
    '6. 每个输入 tabId 必须且只能出现一次，不能遗漏或编造 tabId。',
    '7. 严格输出 JSON 对象：{"sections":[{"title":"小节名","tabIds":[1,2]}]}，不要输出任何额外解释。',
  ].join('\n');

  const userPayload: Record<string, unknown> = {
    workspace: context.workspaceName,
    tabs: items,
  };
  if (context.todos && context.todos.length > 0) {
    userPayload.todos = context.todos.slice(0, 8);
  }
  if (context.customGroups && context.customGroups.length > 0) {
    userPayload.customGroups = context.customGroups.slice(0, 10);
  }
  if (context.manualDividers && context.manualDividers.length > 0) {
    userPayload.manualDividers = context.manualDividers.slice(0, 8);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 28_000);

  try {
    const resp = await fetchImpl(`${DEEPSEEK_API_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(userPayload) },
        ],
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      if (resp.status === 401) throw new Error('DeepSeek API Key 无效或已过期');
      if (resp.status === 402) throw new Error('DeepSeek 账户余额不足');
      if (resp.status === 429) throw new Error('DeepSeek 请求过于频繁，请稍后重试');
      const errText = await resp.text().catch(() => '');
      throw new Error(`DeepSeek 接口返回 ${resp.status}${errText ? `：${errText.slice(0, 120)}` : ''}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('DeepSeek 未返回有效内容');
    }

    return reconcileAiSections(content, items.map((i) => i.tabId));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('DeepSeek 请求超时，请稍后重试');
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function testDeepSeekConnection(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; error?: string }> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: '请先输入 DeepSeek API Key' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetchImpl(`${DEEPSEEK_API_BASE}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    if (resp.ok) return { ok: true };
    if (resp.status === 401) return { ok: false, error: 'API Key 无效或未授权' };
    if (resp.status === 402) return { ok: false, error: '账户余额不足' };
    return { ok: false, error: `连接失败（HTTP ${resp.status}）` };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: '连接超时，请检查网络' };
    }
    return { ok: false, error: err instanceof Error ? err.message : '网络请求失败' };
  } finally {
    clearTimeout(timeout);
  }
}
