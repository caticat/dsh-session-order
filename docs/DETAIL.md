# Session order

Keeps sidebar sessions sorted by name. The switch is the sidebar's own **View options → Manual / Last updated** menu; no additional setting exists.

## Behaviour

| Sidebar menu | Behaviour |
|---|---|
| **Manual** | Sessions sort by name ascending |
| **Last updated** | Plugin stays dormant; native recency order |

The sort rule is fixed:

1. Name ascending via `Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })` — Chinese by pinyin, Latin after Chinese, `v2` before `v10`, case-insensitive.
2. Most recently updated first, only for identical names.
3. Session id, as a stable final tie-break.

## Scope

Sorting happens **inside each Workspace group and inside Ungrouped**. The order of the groups themselves belongs to the Workspace registry and is not modified.

Preserved host behaviour: the leading New Session row, the pinned partition, the archived partition (hidden by default), and the exclusion of subagent and side sessions.

## Limitations

- **Naming determines clustering.** Titles without a shared prefix sort by first character and will not group by topic. `环境-日志分析` clusters; `评估会话排序插件` does not.
- **Dragging does not stick** while the plugin is active — a dragged row returns to its alphabetical position on the next re-application. Use **Last updated** to drag freely.
- **The menu reads "Manual"** rather than a new "Alphabetical" item, because the host's sort modes are a closed set (`'manual' | 'updated'`) and the View options menu is not an extension point.
- **Chinese sorts before Latin.** This follows from `Intl.Collator('zh-CN')` and means English-named sessions land after Chinese-named ones.

## Disabling

Disabling performs no cleanup. The sidebar keeps the order it had at that moment, because the order lives in the host's view store (`dsh.workspace.view.v5`). New sessions append by recency. Pick **Last updated** to return to recency order.

## Install

Add this directory from **Plugins → Add plugin**, or install the bundle and enable the `session-order` row. Requires DSH `^0.3.0-rc.2`.

## Unverified at release

- That writing the view store re-renders the sidebar immediately (the store's `update` notifies subscribers, but this was not exercised in a running page).
