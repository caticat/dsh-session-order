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
        return String(a.id) === String(b.id) ? 0 : String(a.id) < String(b.id) ? -1 : 1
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
        // Presence only: the services are re-read on every pass, because a reloaded
        // controller replaces its instance and a captured one would go stale.
        if (ctx.get('sessions') === undefined || ctx.get('workspaces') === undefined) {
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

          // Re-entrancy guard: a write updates the same store we observe, and a
          // listener that runs synchronously during write must not start another pass.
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

            // Re-read the services: a reloaded controller replaces the instance the
            // closure captured at apply time, and a stale one would stop updating.
            const sessionService = ctx.get('sessions')
            const workspaceService = ctx.get('workspaces')
            if (sessionService === undefined || workspaceService === undefined) return

            const list = sessionService.list.getSnapshot()
            const ws = workspaceService.list.getSnapshot()
            if (list.phase !== 'ready' || ws.phase !== 'ready') return

            const saved = view.sessionOrderByAccount ?? {}
            const pending = []

            /**
             * Queue one account when its saved order differs from the alpha order.
             * An account with a member whose summary has not arrived yet is skipped:
             * writing a partial sequence would drop that Session from the saved order
             * until the next pass.
             */
            const consider = (accountKey, memberIds) => {
              const rows = []
              for (const id of new Set(memberIds)) {
                const row = list.byId[id]
                if (row === undefined) return
                rows.push(row)
              }
              const ids = sortSessions(rows, collator).map(s => s.id)
              const current = saved[accountKey] ?? []
              if (!sameOrder(current, ids)) pending.push([accountKey, ids])
            }

            const accounted = new Set()
            for (const workspace of ws.items) {
              for (const id of workspace.sessionIds) accounted.add(id)
              consider(workspace.workspaceId, workspace.sessionIds)
            }

            // Only ordinary Sessions belong to the browser accounts: subagent and
            // side Sessions are rendered under their parent, never as their own row.
            const ordinary = id => {
              const row = list.byId[id]
              if (row === undefined) return false
              return row.origin !== 'subagent' && row.origin !== 'side'
            }

            // Sessions outside every Workspace live in the root-level Ungrouped bucket.
            const stray = list.ids.filter(id => ordinary(id) && !accounted.has(id))
            consider(UNGROUPED_KEY, stray)

            // The flat "In one list" grouping keeps its own account.
            consider(FLAT_SESSION_ORDER_KEY, list.ids.filter(ordinary))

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

          // Coalesce bursts without postponing updates during continuous output.
          let timer = null
          let disposed = false
          function scheduleOrder() {
            if (disposed || writing || timer !== null) return
            timer = setTimeout(() => {
              timer = null
              if (disposed) return
              try { applyOrder() } catch (error) {
                publish({ status: 'error', message: String(error) })
              }
            }, 150)
          }
          const disposers = []
          const track = (source, listener) => {
            if (source === undefined || typeof source.subscribe !== 'function') return
            const off = source.subscribe(listener)
            if (typeof off === 'function') disposers.push(off)
          }

          const disposeAll = () => {
            for (const off of disposers.splice(0)) {
              try { off() } catch { /* a closed source must not block the rest */ }
            }
          }

          // Subscribe once, to whatever the controllers are at mount time. The
          // listener only re-applies the order; it never re-subscribes, because a
          // subscribe that fires synchronously would recurse without bound.
          const sessionService = ctx.get('sessions')
          const workspaceService = ctx.get('workspaces')
          const localeService = ctx.get('locale')
          try {
            track(store, scheduleOrder)
            if (sessionService !== undefined) track(sessionService.list, scheduleOrder)
            if (workspaceService !== undefined) track(workspaceService.list, scheduleOrder)
            if (localeService !== undefined) track(localeService, scheduleOrder)

            applyOrder()
          } catch (error) {
            disposed = true
            clearTimeout(timer)
            disposeAll()
            throw error
          }

          return () => {
            disposed = true
            clearTimeout(timer)
            disposeAll()
            publish({ status: 'disposed' })
          }
        }))
      },
    }
  },
})
