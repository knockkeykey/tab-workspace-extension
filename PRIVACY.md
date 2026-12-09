# TabSpace 隐私政策 / Privacy Policy

最后更新 / Last updated: 2026-12-09

## 1. 用途 / Purpose

TabSpace 的用途是：**在侧边栏整理浏览工作区**。树形标签、标签分组、归档、快捷链接、待办和休息提醒用于支持该工作区体验。

TabSpace helps you **organize browsing workspaces in the side panel**. Tab trees, tab groups, archives, quick links, to-do lists, and break reminders support this workspace experience.

## 2. 在本机处理的数据 / Data processed on your device

TabSpace 会通过 Chrome 扩展 API 在本机读取、使用或保存以下数据：

- 标签页的网址、标题、图标信息、窗口与分组关系，用于展示标签树、识别标签、去重和恢复归档。
- 工作区、归档、标签规则、快捷链接、待办内容、提醒设置和界面偏好，用于保存你的配置。
- 匹配已启用网页内容规则的页面文字，用于识别标签。规则包括默认启用的 ONES 类型识别规则，也包括你自行配置的规则。网页文字在内存中匹配；扩展保存匹配后的标签结果，不保存原始网页文字。
- 页面路由和全屏状态，用于更新标签信息，以及在启用相应设置时自动收起侧边栏。
- 常用网站标签提醒开启后，仅在本机记录域名、最近 7 天用于判断访问频率的时间和你的标签、暂停或不再提醒选择；不读取已有浏览历史，此提醒功能不向 AI 或服务器发送记录。关闭提醒后停止新增统计，已命名或不再提醒的域名也停止统计。

TabSpace locally reads, uses, or stores tab URLs, titles, favicon information, window/group relationships, workspaces, archives, tagging rules, quick links, to-do content, reminder settings, and preferences. These support tab display, tagging, deduplication, session restoration, and your workspace configuration.

Enabled DOM rules inspect page text locally, including the ONES type rules enabled by default and rules you configure. Raw page text is matched in memory and is not saved; resulting tags may be saved. Page route and fullscreen events support tab updates and automatic side-panel hiding when enabled.

When frequent-site tagging reminders are enabled, domain names, visit times needed for the rolling seven-day threshold, and your label or reminder choices are stored locally. This feature does not read existing browser history or send records to AI or servers. Collection stops when reminders are disabled or a domain is labeled or ignored.

## 3. 存储、传输与分享 / Storage, transmission, and sharing

扩展数据保存在当前 Chrome 配置的 `chrome.storage.local` 中，不使用 `chrome.storage.sync`。TabSpace 没有开发者后端、统计追踪或广告 SDK，不向开发者或第三方服务器上传这些工作区数据或网页文字，也不出售或用于广告定向。

点击链接、打开或恢复标签页时，Chrome 会按你的操作访问对应网站；网站自身的数据处理受其隐私政策约束。显示站点图标使用 Chrome 提供的 favicon 接口。

Data is stored in `chrome.storage.local` for your Chrome profile, not `chrome.storage.sync`. TabSpace has no developer backend, analytics tracking, or advertising SDK. It does not upload this workspace data or inspected page text to developer or third-party servers, sell it, or use it for advertising targeting.

Opening links or restoring tabs causes Chrome to visit the corresponding websites at your direction. Those websites have their own privacy practices. Site icons use Chrome's favicon API.

## 4. 权限用途 / Permissions

| 权限 / Permission | 用途 / Use |
| --- | --- |
| `tabs`, `tabGroups` | 读取标签信息，管理标签、窗口中的标签关系及分组，进行去重与归档恢复。Read and manage tabs and tab groups for workspace organization, deduplication, and restoration. |
| `webNavigation` | 区分主动打开网页与刷新、恢复、前进后退、自动跳转，用于本机常用域名标签提醒。Distinguish deliberate page visits from reloads, restoration, history traversal, and automatic redirects for local frequent-domain tagging reminders. |
| `sidePanel` | 显示侧边栏工作区。Display the workspace side panel. |
| `storage` | 保存本机配置与工作区数据。Store local settings and workspace data. |
| `alarms`, `notifications` | 调度并显示待办、倒计时和休息提醒。Schedule and display task, countdown, and break reminders. |
| `favicon` | 通过 Chrome 接口显示站点图标。Display site icons through Chrome's API. |
| `scripting`, `http://*/*`, `https://*/*` | 在允许访问的 HTTP/HTTPS 页面运行随扩展打包的内容脚本，用于网页文字规则、路由变化和全屏事件检测。内容脚本默认匹配 HTTP/HTTPS 页面；仅在存在匹配的已启用 DOM 规则时读取页面文字。Run bundled content scripts on permitted HTTP/HTTPS pages for DOM tagging, route changes, and fullscreen events. Scripts match HTTP/HTTPS pages by default; page text is inspected only for applicable enabled DOM rules. |

## 5. 保留、导出与删除 / Retention, export, and deletion

本机数据会保留至被删除、扩展存储被清除或扩展被卸载。你可以在界面中删除相应待办、快捷链接或归档，也可以卸载扩展以清除其本机存储。

你主动导出的备份是未加密的 JSON 文件，可能包含网址、标题、待办和其他工作区数据。备份由你自行保管；卸载扩展不会删除导出的文件，需另行删除。不要把含私人信息的备份上传到公开仓库或公开 Issue。

Local data remains until deleted, extension storage is cleared, or the extension is uninstalled. Individual to-do items, quick links, and archives can be deleted in the interface.

Backups you explicitly export are unencrypted JSON files that may contain URLs, titles, to-do content, and other workspace data. You control these files. Uninstalling the extension does not delete exported backups; delete them separately. Do not post private backups in public repositories or issues.

## 6. 有限使用承诺 / Limited Use

TabSpace 对通过 Chrome 扩展 API 获得的信息的使用遵守 Chrome Web Store User Data Policy，包括 Limited Use 要求。这些信息仅用于上述用户可见功能，不用于广告、出售或与用途无关的分析；开发者不接收或人工查看扩展保存在你本机的数据。

TabSpace's use of information received through Chrome extension APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. Information is used only for the user-facing features described above, not for advertising, sale, or unrelated analysis. The developer does not receive or manually access data stored locally by the extension.

## 7. 联系方式 / Contact

隐私问题可通过 GitHub Issues 提交。Issue 是公开的，请勿附上私人网址、待办、页面内容或未经脱敏的备份。

For privacy questions, open a GitHub issue. Issues are public; do not include private URLs, tasks, page content, or backups containing personal information.

https://github.com/knockkeykey/tab-workspace-extension/issues
