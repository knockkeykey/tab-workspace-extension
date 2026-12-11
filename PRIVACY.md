# TabSpace 隐私政策 / Privacy Policy

最后更新 / Last updated: 2026-12-11

## 1. 用途 / Purpose

TabSpace 的用途是：**在侧边栏整理浏览工作区**。树形标签、标签分组、归档、快捷链接、待办和休息提醒用于支持该工作区体验。

TabSpace helps you **organize browsing workspaces in the side panel**. Tab trees, tab groups, archives, quick links, to-do lists, and break reminders support this workspace experience.

## 2. 在本机处理的数据 / Data processed on your device

TabSpace 会通过 Chrome 扩展 API 在本机读取、使用或保存以下数据：

- 标签页的网址、标题、图标信息、窗口与分组关系，用于展示标签树、识别标签、去重和恢复归档。
- 工作区、归档、标签规则、快捷链接、待办内容、提醒设置和界面偏好，用于保存你的配置。
- 你主动粘贴、拖入或选择的暂存图片原文件及其名称、格式、大小，用于本机图片暂存、预览、复制和下载。扩展只在你粘贴图片时接收剪贴板内容，不在后台读取剪贴板；暂存图片不参与 AI 整理请求。
- 匹配已启用网页内容规则的页面文字，用于识别标签。规则包括按需启用的 ONES 类型识别规则，也包括你自行配置的规则。网页文字在内存中匹配；扩展保存匹配后的标签结果，不保存原始网页文字。
- 页面路由和全屏状态，用于更新标签信息，以及在启用相应设置时自动收起侧边栏。
- 常用网站标签提醒开启后，仅在本机记录域名、最近 7 天用于判断访问频率的时间和你的标签、暂停或不再提醒选择；不读取已有浏览历史，此提醒功能不向 AI 或服务器发送记录。关闭提醒后停止新增统计，已命名或不再提醒的域名也停止统计。

TabSpace locally reads, uses, or stores tab URLs, titles, favicon information, window/group relationships, workspaces, archives, tagging rules, quick links, to-do content, reminder settings, and preferences. These support tab display, tagging, deduplication, session restoration, and your workspace configuration.

Original images you explicitly paste, drop, or select, together with their names, formats, and sizes, are stored locally for image staging, preview, copying, and downloading. Clipboard content is received when you paste; the extension does not read the clipboard in the background. Staged images are not included in AI organization requests.

Enabled DOM rules inspect page text locally, including ONES type rules you choose to enable and rules you configure. Raw page text is matched in memory and is not saved; resulting tags may be saved. Page route and fullscreen events support tab updates and automatic side-panel hiding when enabled.

When frequent-site tagging reminders are enabled, domain names, visit times needed for the rolling seven-day threshold, and your label or reminder choices are stored locally. This feature does not read existing browser history or send records to AI or servers. Collection stops when reminders are disabled or a domain is labeled or ignored.

## 3. 存储、传输与分享 / Storage, transmission, and sharing

扩展设置和工作区记录保存在当前 Chrome 配置的 `chrome.storage.local` 中，暂存原图保存在扩展的本机 IndexedDB 中，不使用 `chrome.storage.sync`。TabSpace 没有开发者后端、统计追踪或广告 SDK，开发者不接收这些工作区数据或网页文字，也不出售或用于广告定向。除下述由你主动触发的可选 DeepSeek 功能外，工作区数据和网页文字仅在本机处理。

点击链接、打开或恢复标签页时，Chrome 会按你的操作访问对应网站；网站自身的数据处理受其隐私政策约束。显示站点图标使用 Chrome 提供的 favicon 接口。

Settings and workspace records are stored in `chrome.storage.local` for your Chrome profile; original staged images are stored in the extension's local IndexedDB, not `chrome.storage.sync`. TabSpace has no developer backend, analytics tracking, or advertising SDK. The developer does not receive workspace data or inspected page text, sell it, or use it for advertising targeting. Apart from the optional, user-initiated DeepSeek features described below, workspace data and inspected page text are processed locally.

Opening links or restoring tabs causes Chrome to visit the corresponding websites at your direction. Those websites have their own privacy practices. Site icons use Chrome's favicon API.

### 可选 DeepSeek AI 整理 / Optional DeepSeek AI organization

此功能需要你自行填写 DeepSeek API Key，并主动点击 AI 语义整理后才发送整理请求。扩展直接通过 HTTPS 请求 `api.deepseek.com`，发送当前工作区名称、根标签标题、精简站点路径（包括支持的 SPA 路由）、已有标签、子标签摘要，以及有限数量的未完成待办、自定义分组和手动分隔线名称。网址查询参数会被移除；标题、路径和待办仍可能包含私人或业务信息，请仅在愿意将这些信息交给 DeepSeek 处理时使用。

页面主标题辅助识别默认开启，可在设置中关闭。开启时读取未休眠根标签页的首个合适 `h1` 或页面描述/标题元信息（最多 80 字）并随整理请求发送，不发送整页正文。点击“测试连接”会携带 API Key 请求 DeepSeek 的模型列表，不发送工作区内容。API Key 保存在本机设置中，仅作为访问 DeepSeek 的认证凭据；DeepSeek 对收到的数据的处理受其服务条款和隐私政策约束。

AI organization requires your own DeepSeek API key and sends organization requests only when you explicitly invoke it. The extension contacts `api.deepseek.com` directly over HTTPS with the workspace name, root-tab titles, shortened site paths (including supported SPA routes), existing labels, child-tab summaries, and a limited number of unfinished to-do items, custom group names, and manual divider names. URL query parameters are removed. Titles, paths, and tasks may still contain private or business information; use the feature only if you wish to share that information with DeepSeek.

Page-heading assistance is enabled by default and can be disabled in settings. When enabled, it reads a suitable `h1` or description/title metadata from non-discarded root tabs (up to 80 characters) and includes it in the request; it does not send full page bodies. “Test connection” authenticates with your API key to request DeepSeek's model list without sending workspace content. The key is stored in local settings and used to authenticate directly to DeepSeek. DeepSeek handles received data under its own terms and privacy policy.

## 4. 权限用途 / Permissions

| 权限 / Permission | 用途 / Use |
| --- | --- |
| `tabs`, `tabGroups` | 读取标签信息，管理标签、窗口中的标签关系及分组，进行去重与归档恢复。Read and manage tabs and tab groups for workspace organization, deduplication, and restoration. |
| `webNavigation` | 区分主动打开网页与刷新、恢复、前进后退、自动跳转，用于本机常用域名标签提醒。Distinguish deliberate page visits from reloads, restoration, history traversal, and automatic redirects for local frequent-domain tagging reminders. |
| `sidePanel` | 显示侧边栏工作区。Display the workspace side panel. |
| `storage` | 保存本机配置、工作区数据和你填写的 DeepSeek API Key。Store local settings, workspace data, and your DeepSeek API key. |
| `sessions` | 识别和恢复最近关闭的标签页，衔接工作区树形关系与分类。Identify and restore recently closed tabs and reconnect workspace hierarchy and categories. |
| `alarms`, `notifications` | 调度并显示待办、倒计时和休息提醒。Schedule and display task, countdown, and break reminders. |
| `favicon` | 通过 Chrome 接口显示站点图标。Display site icons through Chrome's API. |
| `scripting`, `http://*/*`, `https://*/*` | 在允许访问的 HTTP/HTTPS 页面运行随扩展打包的内容脚本，用于网页文字规则、路由变化和全屏事件检测。内容脚本默认匹配 HTTP/HTTPS 页面；仅在存在匹配的已启用 DOM 规则时读取页面文字。Run bundled content scripts on permitted HTTP/HTTPS pages for DOM tagging, route changes, and fullscreen events. Scripts match HTTP/HTTPS pages by default; page text is inspected for applicable enabled DOM rules, or headings/descriptions for user-initiated AI organization when heading assistance is enabled. |

## 5. 保留、导出与删除 / Retention, export, and deletion

本机数据会保留至被删除、扩展存储被清除或扩展被卸载。你可以在界面中删除相应待办、快捷链接或归档，也可以卸载扩展以清除其本机存储。暂存图片也可在界面中删除；撤回历史、快照或归档仍引用的原图会保留以支持恢复，引用清除后才清理原图。

你主动导出的备份是未加密的 JSON 文件，可能包含网址、标题、待办、暂存原图、你填写的 DeepSeek API Key 和其他工作区数据。备份由你自行保管；卸载扩展不会删除导出的文件，需另行删除。不要把含私人信息的备份上传到公开仓库或公开 Issue。

Local data remains until deleted, extension storage is cleared, or the extension is uninstalled. Individual to-do items, quick links, and archives can be deleted in the interface. Staged images can also be deleted in the interface. Originals referenced by undo history, snapshots, or archives remain available for recovery until those references are removed.

Backups you explicitly export are unencrypted JSON files that may contain URLs, titles, to-do content, original staged images, your configured DeepSeek API key, and other workspace data. You control these files. Uninstalling the extension does not delete exported backups; delete them separately. Do not post private backups in public repositories or issues.

## 6. 有限使用承诺 / Limited Use

TabSpace 对通过 Chrome 扩展 API 获得的信息的使用遵守 Chrome Web Store User Data Policy，包括 Limited Use 要求。这些信息仅用于上述用户可见功能，不用于广告、出售或与用途无关的分析；开发者不接收或人工查看扩展保存在你本机的数据。

TabSpace's use of information received through Chrome extension APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. Information is used only for the user-facing features described above, not for advertising, sale, or unrelated analysis. The developer does not receive or manually access data stored locally by the extension.

## 7. 联系方式 / Contact

隐私问题可通过 GitHub Issues 提交。Issue 是公开的，请勿附上私人网址、待办、页面内容或未经脱敏的备份。

For privacy questions, open a GitHub issue. Issues are public; do not include private URLs, tasks, page content, or backups containing personal information.

https://github.com/knockkeykey/tab-workspace-extension/issues
