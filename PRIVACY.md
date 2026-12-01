# Privacy Policy — TabSpace

Last updated: 2026-12-01

TabSpace ("the Extension") is designed to help users organize browser workspaces, tree-structured tabs, smart tab groups, to-do lists, quick links, and Pomodoro timers inside the Chrome Side Panel.

## 1. Data Collection & Transmission

- **No personal data is collected, sold, or transmitted to any external server.**
- TabSpace operates **100% locally** in your browser. It has no backend server, no analytics, no tracking pixels, and no third-party advertising SDKs.

## 2. Local Storage

All user data—including workspace configurations, tab hierarchies, archives, smart grouping rules, to-do items, quick links, Pomodoro settings, and preferences—is stored solely on your device via `chrome.storage.local`.

## 3. Permissions Usage

- **`tabs` & `tabGroups`**: Read and manage open browser tabs and Chrome tab groups to display tree structures, sync workspace groups, deduplicate tabs, and restore archived sessions.
- **`sidePanel`**: Display the main TabSpace interface inside Chrome's native side panel.
- **`storage`**: Persist user workspaces, widgets, rules, to-do lists, and settings locally.
- **`alarms` & `notifications`**: Trigger local reminders for scheduled to-do countdowns and Pomodoro timer sessions.
- **`favicon`**: Display website icons for quick links and tabs using Chrome's built-in `/_favicon/` API.
- **`scripting` & `host_permissions` (`http://*/*`, `https://*/*`)**: Evaluate optional user-defined DOM text/selector tagging rules and detect SPA route changes locally on web pages. Page content is only inspected in-memory when matching user-configured rules and is never stored externally or transmitted anywhere.

## 4. Data Deletion

You can clear all locally stored data at any time by removing the Extension from Chrome or clearing extension storage in browser settings.

## 5. Contact

If you have any questions about this privacy policy, please open an issue at:
https://github.com/knockkeykey/tab-workspace-extension/issues
