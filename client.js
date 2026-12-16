window.__ModuleLoader__.load({
  id: '@local/dsh-session-order',
  factory(require) {
    // ---------------------------------------------------------------------
    // Session Order — keeps sidebar sessions sorted by name.
    //
    // The sidebar derives its order from the workspace view store:
    //   orderBy === 'updated' ? recency : saved manual order
    // so writing the saved order under the built-in "Manual" mode is exactly
    // what dragging a row does. This plugin writes the same place with an
    // alphabetical order instead of a dragged one.
    //
    // Built-in "Last updated" leaves the plugin dormant: the user keeps the
    // native recency order, and switching back to "Manual" re-applies ours.
    // ---------------------------------------------------------------------

    const FLAT_SESSION_ORDER_KEY = '__flat_session_order__'
    const UNGROUPED_KEY = ''

    /**
     * Build a name comparator for one interface language.
     *
     * `zh-CN` sorts Han characters by pinyin, which is what a Chinese reader
     * expects; every other language sorts them by code point. Following the
     * interface language therefore gives each user the ordering their own
     * locale defines, and Latin titles sort identically under all of them.
     * @param localeId - interface language id, such as `zh`, `en`, or `ja`.
     * @returns a numeric comparator over strings.
     */
    function createCollator(localeId) {
      const tag = typeof localeId === 'string' && localeId.startsWith('zh') ? 'zh-CN' : localeId
      try {
        return new Intl.Collator(tag, { numeric: true, sensitivity: 'base' })
      } catch {
        // An unknown tag must not strand the sidebar in an unsorted state.
        return new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
      }
    }

    /**
     * Sort key: the durable title when the host projected one, else the host's
     * `displayTitle`. That field is the sidebar's own label — it falls back to
     * the project directory name for a session with no title yet — so sorting by
     * it keeps the order consistent with what the rows actually show.
     */
    function titleOf(session) {
      const title = typeof session.title === 'string' ? session.title.trim() : ''
      if (title !== '') return title
      const display = typeof session.displayTitle === 'string' ? session.displayTitle.trim() : ''
      return display !== '' ? display : String(session.id)
    }

    /**
     * Sort sessions by name ascending, then most recently updated first, then id.
     * @param rows - session summaries.
     * @param collator - name comparator built by {@link createCollator}.
     * @returns a new array; the input is not mutated.
     */
    function sortSessions(rows, collator) {
      return [...rows].sort((a, b) => {
        const byName = collator.compare(titleOf(a), titleOf(b))
        if (byName !== 0) return byName
        const byTime = (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
        if (byTime !== 0) return byTime
        return String(a.id) < String(b.id) ? -1 : 1
      })
    }

    /** True when two id sequences are identical. */
    function sameOrder(a, b) {
      if (a.length !== b.length) return false
      for (let i = 0; i < a.length; i++) {
        if (String(a[i]) !== String(b[i])) return false
      }
      return true
    }

    /** Resolve the store declaration of a slot entry to its live instance. */
    function instanceOf(entry) {
      const store = entry === undefined ? undefined : entry.store
      if (store === undefined || store === null) return undefined
      // A shared handle declares `create`; a factory store is a callable thunk.
      if (typeof store === 'function') {
        try { return store() } catch { return undefined }
      }
      if (typeof store.create === 'function') {
        try { return store.create() } catch { return undefined }
      }
      return undefined
    }

    /**
     * Publish the plugin's runtime state for diagnostics. The sidebar offers no
     * surface of its own, so a small window handle is the only way a user (or a
     * verification step) can tell whether the plugin loaded and what it decided.
     */
    function publish(state) {
      try { globalThis.__DSH_SESSION_ORDER__ = state } catch { /* a frozen global must not break sorting */ }
    }

    return {
      inject: ['slots', 'sessions', 'workspaces', 'locale'],
      apply(ctx) {
        const sessions = ctx.get('sessions')
        const workspaces = ctx.get('workspaces')
        if (sessions === undefined || workspaces === undefined) {
          publish({ status: 'missing-service' })
          return
        }

        /** Read the interface language, defaulting to the browser's own when absent. */
        const currentLocale = () => {
          const service = ctx.get('locale')
          if (service === undefined) return undefined
          try {
            // LocaleSnapshot exposes the active id as `active`.
            const snapshot = service.getLocale()
            return snapshot !== null && typeof snapshot === 'object' ? snapshot.active : snapshot
          } catch {
            return undefined
          }
        }

        ctx.effect(() => ctx.slots.inject('sidebar.workspaces', () => {
          const entry = ctx.slots.entries('sidebar.workspaces').find(e => e.store !== undefined)
          const instance = instanceOf(entry)
          if (instance === undefined || instance.actions === undefined) {
            publish({ status: 'missing-store' })
            return () => {}
          }

          const store = instance.store !== undefined ? instance.store : instance
          const actions = instance.actions

          // Rebuilt only when the interface language changes.
          let collatorTag
          let collator = createCollator(undefined)

          /** Refresh the comparator when the user switches interface language. */
          function syncCollator() {
            const tag = currentLocale()
            if (tag === collatorTag) return
            collatorTag = tag
            collator = createCollator(tag)
          }

          publish({ status: 'active' })

          // Re-entrancy guard: writing the order updates the same store we observe.
          let writing = false

          /**
           * Recompute the alphabetical order for every account and persist only the
           * accounts whose saved order actually differs, so a settled sidebar stops
           * producing writes.
           */
          function applyOrder() {
            if (writing) return
            syncCollator()
            const view = store.getSnapshot()
            // "Last updated" is the user asking for the native order: stay dormant.
            if (view.orderBy !== 'manual') return

            const list = sessions.list.getSnapshot()
            const ws = workspaces.list.getSnapshot()
            if (list.phase !== 'ready' || ws.phase !== 'ready') return

            const saved = view.sessionOrderByAccount ?? {}
            const pending = []

            /** Queue one account when its saved order differs from the alpha order. */
            const consider = (accountKey, memberIds) => {
              const rows = memberIds.map(id => list.byId[id]).filter(Boolean)
              const ids = sortSessions(rows, collator).map(s => s.id)
              const current = saved[accountKey] ?? []
              if (!sameOrder(current, ids)) pending.push([accountKey, ids])
            }

            const accounted = new Set()
            for (const workspace of ws.items) {
              for (const id of workspace.sessionIds) accounted.add(id)
              consider(workspace.workspaceId, workspace.sessionIds)
            }

            // Sessions outside every Workspace live in the root-level Ungrouped bucket.
            const stray = list.ids.filter(id => id !== undefined && list.byId[id] !== undefined && !accounted.has(id))
            consider(UNGROUPED_KEY, stray)

            // The flat "In one list" grouping keeps its own account.
            const flat = list.ids.filter(id => list.byId[id] !== undefined)
            consider(FLAT_SESSION_ORDER_KEY, flat)

            if (pending.length === 0) return
            writing = true
            try {
              for (const [accountKey, ids] of pending) {
                actions.setSessionOrder(accountKey, ids, {})
              }
            } finally {
              writing = false
            }
            publish({
              status: 'active',
              mode: view.orderBy,
              accounts: pending.length,
              lastWrite: Date.now(),
            })
          }

          const disposers = []
          const track = (source, listener) => {
            if (source === undefined || typeof source.subscribe !== 'function') return
            const off = source.subscribe(listener)
            if (typeof off === 'function') disposers.push(off)
          }

          // Re-apply when the user picks "Manual", after any membership change,
          // and after an interface-language switch (it changes the comparator).
          track(store, applyOrder)
          track(sessions.list, applyOrder)
          track(workspaces.list, applyOrder)
          const localeService = ctx.get('locale')
          if (localeService !== undefined && typeof localeService.subscribe === 'function') {
            track(localeService, applyOrder)
          }

          applyOrder()

          return () => {
            for (const off of disposers) {
              try { off() } catch { /* a closed source must not block the rest */ }
            }
            publish({ status: 'disposed' })
          }
        }))
      },
    }
  },
})
