# Session order

Keeps sidebar sessions sorted by name instead of by recency.

[中文](README.zh.md)

## What it does

The sidebar offers two sort modes in **View options**: **Manual** and **Last updated**. This plugin binds itself to that existing menu — no extra switch, no new menu entry:

| Sidebar menu | Plugin behaviour |
|---|---|
| **Manual** | The plugin keeps every list sorted by name |
| **Last updated** | The plugin stays dormant; native recency order applies |

Switching between the two is the on/off switch. Picking **Last updated** drops the saved name order (that is the host's own behaviour), and picking **Manual** again rebuilds it.

### Sort rule

Exactly two keys, no configuration:

1. **Name ascending**, using a collator that follows the **interface language**:
   - Chinese interface → `zh-CN`, so Han characters sort by pinyin
   - Any other interface → that language's own collation
   - Latin titles sort identically under every language
   - `v2` sorts before `v10`; case is ignored
2. **Most recently updated first** — only when two names are identical
3. Session id — a stable final tie-break

### Pinned sessions

Pinned sessions lead their group, and both partitions are alphabetical. The host splits the list into "pinned, then the rest" when it renders, so the single alphabetical sequence the plugin writes already produces "pinned first, each partition by name" — no extra logic is involved.

### Sorting quality depends on naming quality

Sessions whose titles do not share a prefix sort by their first character, so they will not cluster by topic. Names such as `环境-日志分析`, `开发-登录`, `审查-世界boss` cluster naturally; auto-generated titles such as `评估会话排序插件` do not. Renaming is the intended way to influence the order.

### Known rough edges

- **Full-width and half-width characters are distinct.** `环境－检查` (full-width dash) does not sort next to `环境-检查`.
- **Chinese sorts before Latin** on a Chinese interface, so English-named sessions land after Chinese-named ones.
- **Mixed titles sort by their first character**, so `dsh插件市场…` sits among the `d` entries rather than among the Chinese ones it is conceptually related to.

## Scope and limits

- **Within a group only.** Sessions sort inside each Workspace group and inside Ungrouped; the group order itself belongs to the Workspace registry and is not touched.
- **Built-in behaviour is preserved.** The leading New Session row, the pinned partition, the archived partition (hidden by default), and the exclusion of subagent and side sessions all behave as before.
- **Dragging still works but does not stick.** A dragged row is re-sorted into alphabetical position on the next re-application. Use **Last updated** if you want to drag freely.
- **The menu reads "Manual".** The plugin drives the host's Manual mode, so that item shows the checkmark rather than "Last updated".

## Disabling

Turning the plugin off performs no cleanup. The sidebar keeps **the order it had at that moment**, because the order lives in the host's own view store. New sessions append by recency. To return to recency order, pick **Last updated** in View options.

## Install

Add this directory as a plugin from **Plugins → Add plugin**, or install the bundle and enable the `session-order` row.

Requires DSH `^0.3.0-rc.2`.

## How it works

The sidebar derives its order in `ui-workspace`:

```js
orderBy === 'updated' ? orderByRecency(...) : reconcileManualOrder(...)
```

`reconcileManualOrder` reads `sessionOrderByAccount` from the workspace view store — the same field a row drag writes. This plugin resolves that store's live instance through `ctx.slots.entries('sidebar.workspaces')`, then calls its `setSessionOrder` action with an alphabetical id sequence. It writes only accounts whose saved order actually differs, and ignores its own writes to avoid a feedback loop.

## License

MIT
