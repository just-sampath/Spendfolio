import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  CreditCard,
  Globe2,
  Landmark,
  LayoutGrid,
  LockKeyhole,
  Menu,
  Plus,
  Repeat2,
  Settings2,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react'
import type {
  Budget,
  Deletion,
  Entry,
  Holding,
  Plan,
  Project,
  Reserve,
  Reversed,
  Rewards,
  RewardProgram,
  Statement,
  Subscription,
  Template,
} from '../../domain/model'
import { monthEnd, today, trailingSixMonths } from '../../domain/math'
import { restorableUntil } from '../../domain/journal-operations'
import type { Filters } from '../../data/queries'
import { monthRolls, queryEvents } from '../../data/queries'
import { Ledger } from '../../data/repository'
import { VaultAdapter, vaultExists } from '../../data/vault'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../data/demo'
import { errorText, Mark, Modal, ReadNotice, useRead } from '../shared/components/common'
import { Overview } from '../features/overview/overview'
import { MonthControl } from '../shared/components/month-control'
import { Planning } from '../features/planning/planning'
import { useAppearance, useVisualViewport } from '../shared/appearance'
import { arrange } from '../shared/arrange'
import { idleGuard } from './idle'
import { remind, reminderState } from '../shared/reminders'
import { Accounts } from '../features/accounts/accounts'
import { Activity } from '../features/activity/activity'
import { Budgets } from '../features/planning/budgets'
import { Cards } from '../features/cards/cards'
import { Holdings } from '../features/holdings/holdings'
import { People } from '../features/people/people'
import { Plans } from '../features/planning/plans'
import { Projects } from '../features/planning/projects'
import { Reports } from '../features/reports/reports'
import { loadView, RecoveryBoundary } from '../shared/components/recovery-boundary'
import {
  activeDialog,
  requestDialogClose,
  restoreScreenScroll,
  ScreenHistory,
  ScreenMemory,
} from '../shared/screen-history'
import type { EditorStep, ScreenFrame } from '../shared/screen-history'
import { Subscriptions } from '../features/planning/subscriptions'
import type { FormRequest, Route, ScreenProps, Workspace } from '../shared/types'
import { Settings } from '../features/settings/settings'
import { Gate } from './unlock'

const CardAnalytics = lazy(() => loadView(() => import('../features/cards/card-analytics')))
let editorModule: Promise<typeof import('../features/entries/forms')> | undefined
function loadEditorModule() {
  return (editorModule ??= import('../features/entries/forms').catch((error) => {
    editorModule = undefined
    throw error
  }))
}
const Forms = lazy(() => loadView(loadEditorModule))
const Detail = lazy(() => loadView(async () => ({ default: (await loadEditorModule()).Detail })))

function warmEditorAtIdle() {
  if (editorModule) return
  const warm = () => {
    loadEditorModule().catch(() => {
      // Optional warmup: only a requested editor reports a load error.
    })
  }
  if (typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function') {
    const task = window.requestIdleCallback(warm)
    return () => window.cancelIdleCallback(task)
  }
  const task = window.setTimeout(warm, 250)
  return () => window.clearTimeout(task)
}
const nav = [
  { id: 'overview', name: 'Today', Icon: LayoutGrid },
  { id: 'activity', name: 'Activity', Icon: BookOpen },
  { id: 'accounts', name: 'Accounts', Icon: Wallet },
  { id: 'cards', name: 'Credit cards', Icon: CreditCard },
  { id: 'people', name: 'Shared money', Icon: Users },
  { id: 'projects', name: 'Trips & projects', Icon: Globe2 },
  { id: 'planning', name: 'Plans', Icon: CalendarDays },
  { id: 'plans', name: 'Plans & EMIs', Icon: CalendarDays },
  { id: 'subscriptions', name: 'Subscriptions', Icon: Repeat2 },
  { id: 'holdings', name: 'Holdings', Icon: Landmark },
  { id: 'budgets', name: 'Budgets & reserves', Icon: ClipboardList },
  { id: 'reports', name: 'Insights', Icon: BarChart3 },
  { id: 'card-analytics', name: 'Card analytics', Icon: BarChart3 },
  { id: 'settings', name: 'Vault', Icon: Settings2 },
] as const
const primaryIds: Route[] = ['overview', 'activity', 'accounts', 'planning', 'reports', 'settings']
const primaryNav = primaryIds.map((id) => nav.find((item) => item.id === id)!)
const routeGroup = (route: Route): Route =>
  route === 'cards' || route === 'holdings' || route === 'card-analytics'
    ? 'accounts'
    : ['people', 'projects', 'plans', 'subscriptions', 'budgets'].includes(route)
      ? 'planning'
      : route
const menuGroups = [
  { name: 'Book', items: nav.filter((n) => ['overview', 'activity', 'accounts', 'cards', 'holdings'].includes(n.id)) },
  {
    name: 'Plan ahead',
    items: nav.filter((n) => ['planning', 'projects', 'people', 'plans', 'subscriptions', 'budgets'].includes(n.id)),
  },
  {
    name: 'Review & protect',
    items: nav.filter((n) => n.id === 'reports' || n.id === 'card-analytics' || n.id === 'settings'),
  },
]
interface Session {
  ledger: Ledger
  demo: boolean
  key: number
}
interface EditorVisit {
  id: number
  step: EditorStep
  saving: boolean
}
const Message = ({ children }: { children: string }) => (
  <div className="wait-screen" role="status">
    <Mark />
    {children}
  </div>
)

export function App() {
  const [session, setSession] = useState<Session>(),
    [existing, setExisting] = useState<boolean>(),
    [gateError, setGateError] = useState('')
  const serial = useRef(0),
    openedVault = useRef<VaultAdapter | undefined>(undefined)
  // A whole-app fault unmounts the owning session. Release its local key too.
  useEffect(() => () => openedVault.current?.lock(false), [])
  const appearance = useAppearance()
  useVisualViewport()
  const consult = () =>
    vaultExists()
      .then(setExisting)
      .catch((e) => {
        setGateError(errorText(e))
        setExisting(false)
      })
  useEffect(() => {
    void consult()
  }, [])
  function activate(adapter: VaultAdapter) {
    openedVault.current?.lock(false)
    openedVault.current = adapter
    setExisting(true)
    setSession({ ledger: new Ledger(adapter), demo: false, key: ++serial.current })
  }
  const leave = () => {
    openedVault.current = undefined
    setSession(undefined)
    void consult()
  }
  if (session)
    return <MoneyBook key={session.key} session={session} leave={leave} activate={activate} appearance={appearance} />
  if (existing === undefined) return <Message>Opening your money book…</Message>
  return (
    <Gate
      exists={existing}
      initialProblem={gateError}
      activate={activate}
      sample={async () => {
        const ledger = await demoBook()
        setSession({ ledger, demo: true, key: ++serial.current })
      }}
    />
  )
}

async function loadWorkspace(ledger: Ledger, month: string): Promise<Workspace> {
  return ledger.snapshot('workspace:' + month, async () => {
    const [
      accounts,
      catalog,
      recent,
      statements,
      rewards,
      rewardPrograms,
      plans,
      projects,
      holdings,
      subscriptions,
      reserves,
      budgets,
      templates,
      reversed,
      deletions,
    ] = await Promise.all([
      ledger.accounts(),
      ledger.book(),
      queryEvents(ledger, { from: month + '-01', through: monthEnd(month) }),
      ledger.list<Statement>('statement'),
      ledger.list<Rewards>('reward'),
      ledger.list<RewardProgram>('reward-program'),
      ledger.list<Plan>('plan'),
      ledger.list<Project>('project'),
      ledger.list<Holding>('holding'),
      ledger.list<Subscription>('subscription'),
      ledger.list<Reserve>('reserve'),
      ledger.list<Budget>('budget'),
      ledger.list<Template>('template'),
      ledger.list<Reversed>('reversed'),
      ledger.list<Deletion>('deletion'),
    ])
    const months = await monthRolls(ledger, trailingSixMonths(month))
    return arrange({
      accounts,
      catalog,
      recent: recent.items.slice(0, 10),
      statements,
      rewards,
      rewardPrograms,
      plans,
      projects,
      holdings,
      subscriptions,
      reserves,
      budgets,
      templates,
      months,
      voided: new Map(
        reversed.map((r) => [r.id.slice('reversed:'.length), r.by.endsWith(':reversal') ? 'corrected' : 'reversed']),
      ),
      deletions: deletions
        .filter((d) => !d.restored)
        .sort((a, b) => b.day.localeCompare(a.day) || a.entry.localeCompare(b.entry)),
    })
  })
}
/** Watch the next local midnight, including short or long daylight-saving days.
 * On wake or opening a form, sample the clock again rather than waiting for a timer. */
function useBookCalendar(demo: boolean) {
  const [calendar, setCalendar] = useState(() => {
    const day = demo ? DEMO_DATE : today()
    return { day, month: demo ? DEMO_MONTH : day.slice(0, 7) }
  })
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refresh = useCallback(
    function refresh(): string {
      if (demo) return DEMO_DATE
      const now = new Date(),
        day = today(now)
      setCalendar((previous) =>
        previous.day === day
          ? previous
          : {
              day,
              month: previous.month === previous.day.slice(0, 7) ? day.slice(0, 7) : previous.month,
            },
      )
      clearTimeout(timer.current)
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
      timer.current = setTimeout(refresh, midnight.getTime() - now.getTime())
      return day
    },
    [demo],
  )
  useEffect(() => {
    if (demo) return
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearTimeout(timer.current)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [demo, refresh])
  const setMonth = (month: string) =>
    setCalendar((previous) => (previous.month === month ? previous : { ...previous, month }))
  return { ...calendar, setMonth, refresh }
}
const screens = {
  overview: Overview,
  activity: Activity,
  accounts: Accounts,
  cards: Cards,
  'card-analytics': CardAnalytics,
  people: People,
  projects: Projects,
  planning: Planning,
  plans: Plans,
  subscriptions: Subscriptions,
  holdings: Holdings,
  budgets: Budgets,
  reports: Reports,
}
function MoneyBook({
  session,
  leave,
  activate,
  appearance,
}: {
  session: Session
  leave: () => void
  activate: (a: VaultAdapter) => void
  appearance: ReturnType<typeof useAppearance>
}) {
  const { ledger, demo } = session
  const { day, month, setMonth, refresh: refreshCalendar } = useBookCalendar(demo)
  const [screenHistory] = useState(() => new ScreenHistory())
  const [view, setView] = useState(screenHistory.first)
  const { route, filters: initialFilters } = view
  const [rev, setRev] = useState(0),
    [notice, setNotice] = useState<{ id: number; text: string }>()
  const noticeIndex = useRef(0)
  const workspaceRead = useRead(month, rev, () => loadWorkspace(ledger, month))
  const { value: snapshot, lastValue: lastWorkspace, lastVersion } = workspaceRead
  // Keep mounted screens and drafts while reading a different month. Only the
  // selected month's completed rollups and entries may fill monthly sections.
  const data = useMemo(() => {
    const workspace = snapshot ?? lastWorkspace
    if (!workspace) return
    return {
      ...workspace,
      recent: snapshot?.recent ?? [],
      months: snapshot?.months ?? [],
      deletions: workspace.deletions.filter((deletion) => restorableUntil(deletion.day) >= day),
    }
  }, [snapshot, lastWorkspace, day])
  // A failure after a posting cannot present the earlier revision as current.
  const priorRevisionUnavailable = (workspaceRead.loading || !!workspaceRead.error) && lastVersion !== rev
  const [form, setForm] = useState<{ id: number; request: FormRequest }>(),
    [selected, setSelected] = useState<{ id: number; entry: Entry }>(),
    [more, setMore] = useState(false)
  const [failedFormId, setFailedFormId] = useState<number>()
  const [savingEditorId, setSavingEditorId] = useState<number>()
  const shouldWarmEditor = route === 'overview' && Boolean(snapshot) && !form && !selected
  useEffect(() => {
    if (shouldWarmEditor) return warmEditorAtIdle()
  }, [shouldWarmEditor])
  const editorIndex = useRef(0),
    notified = useRef(new Set<string>()),
    [remindersFailed, setRemindersFailed] = useState(false)
  const discardGuard = useRef<(() => boolean) | undefined>(undefined),
    editor = useRef<EditorVisit | undefined>(undefined)
  const pendingEditorBack = useRef<(() => void) | undefined>(undefined)
  const [discard, setDiscard] = useState<(() => void) | null>(null)
  // Claim synchronously, before React renders the busy button or a file read
  // starts. All close paths consult the same editor visit, not the button.
  const beginSave = (id: number) => {
    const visit = editor.current
    if (visit?.id !== id || visit.saving) return
    visit.saving = true
    setSavingEditorId(id)
    setDiscard(null)
    return () => {
      visit.saving = false
      if (editor.current === visit) setSavingEditorId(undefined)
    }
  }
  const beforeExit = (next: () => void) => {
    const visit = editor.current
    if (visit?.saving) return
    if (visit?.step === 'form' && discardGuard.current?.()) {
      setDiscard(() => () => {
        if (editor.current === visit && !visit.saving) next()
      })
    } else next()
  }
  const onScreen = (next: () => void) => {
    if (!screenHistory.current) return
    if (pendingEditorBack.current) pendingEditorBack.current = next
    else next()
  }
  const clearEditor = () => {
    editor.current = undefined
    setForm(undefined)
    setSelected(undefined)
    setDiscard(null)
    setSavingEditorId(undefined)
  }
  const dismissEditor = (next?: () => void) => {
    if (!editor.current) {
      if (next) onScreen(next)
      return
    }
    clearEditor()
    if (screenHistory.current?.editor) {
      pendingEditorBack.current = () => next?.()
      history.back()
    } else next?.()
  }
  const captureView = () => {
    view.scroll = window.scrollY
    view.month = { value: month, day }
  }
  const changeView = (next: ScreenFrame) => {
    if (next === view) return
    captureView()
    if (next.month) {
      const followedToday = next.month.value === next.month.day.slice(0, 7)
      setMonth(followedToday ? day.slice(0, 7) : next.month.value)
    }
    setView(next)
    setMore(false)
  }
  useLayoutEffect(() => {
    const stopHistory = screenHistory.start()
    const keepPending = (event: BeforeUnloadEvent) => {
      if (editor.current?.saving) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', keepPending)
    return () => {
      editor.current = undefined
      pendingEditorBack.current = undefined
      window.removeEventListener('beforeunload', keepPending)
      stopHistory()
    }
  }, [screenHistory])
  useLayoutEffect(() => {
    const back = (event: PopStateEvent) => {
      const destination = screenHistory.follow(event.state)
      const completeClose = pendingEditorBack.current
      if (completeClose) {
        pendingEditorBack.current = undefined
        if (!destination) screenHistory.ignoreUnknown(view)
        completeClose()
        return
      }
      const activeEditor = editor.current
      const dialog = activeDialog()
      if (activeEditor) {
        if (activeEditor.saving) {
          screenHistory.rearm(view, activeEditor.step, destination)
          return
        }
        if (discard || dialog?.parentElement?.closest('dialog:modal')) {
          screenHistory.rearm(view, activeEditor.step, destination)
          if (discard) setDiscard(null)
          else if (dialog) requestDialogClose(dialog)
          return
        }
        if (activeEditor.step === 'form' && discardGuard.current?.()) {
          screenHistory.rearm(view, 'form', destination)
          setDiscard(() => () => {
            if (editor.current === activeEditor && !activeEditor.saving) dismissEditor()
          })
          return
        }
        clearEditor()
      } else if (dialog && destination?.frame !== view) {
        // A screen-owned statement dialog can have an unsaved draft too.
        // Let its existing close guard decide before leaving this screen.
        screenHistory.rearm(view, undefined, destination)
        requestDialogClose(dialog)
        return
      }
      if (!destination) {
        screenHistory.ignoreUnknown(view)
        return
      }
      if (destination.editor) screenHistory.dropEditor(destination.frame)
      changeView(destination.frame)
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  })
  useEffect(() => {
    if (!(ledger.adapter instanceof VaultAdapter)) return
    const adapter = ledger.adapter
    const unsubscribe = adapter.subscribe((locked) => {
      ledger.clearProjections()
      if (locked) leave()
      else setRev((v) => v + 1)
    })
    const idle = idleGuard(() => adapter.lock())
    // Capture runs before any button, so the tap that wakes the book cannot also act on it.
    const touch = (e: Event) => {
      if (idle.touch()) e.stopImmediatePropagation()
    }
    const wake = () => {
      idle.check()
    }
    const timeout = setInterval(wake, 15_000)
    const closePage = () => adapter.lock(false)
    const activity = ['pointerdown', 'keydown', 'touchstart'],
      waking = ['focus', 'pageshow']
    for (const name of activity) window.addEventListener(name, touch, { capture: true, passive: true })
    for (const name of waking) window.addEventListener(name, wake)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pagehide', closePage)
    return () => {
      unsubscribe()
      clearInterval(timeout)
      window.removeEventListener('pagehide', closePage)
      document.removeEventListener('visibilitychange', wake)
      for (const name of activity) window.removeEventListener(name, touch, { capture: true })
      for (const name of waking) window.removeEventListener(name, wake)
    }
  }, [ledger])
  useEffect(() => {
    if (!notice) return
    const words = notice.text.trim().split(/\s+/).length
    const duration = Math.min(12_000, Math.max(3600, 1500 + words * 290))
    const timer = setTimeout(() => setNotice((current) => (current === notice ? undefined : current)), duration)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    if (demo || !data || reminderState() !== 'on') return
    for (const s of data.subscriptions) {
      const k = s.id + ':' + s.next
      if (s.reminder && s.status === 'active' && s.next <= day && !notified.current.has(k)) {
        notified.current.add(k)
        void remind('A subscription you marked for reminders is due.', k).then((shown) => setRemindersFailed(!shown))
      }
    }
  }, [data, day, demo])
  const navigate = (route: Route, filters?: Filters) =>
    beforeExit(() =>
      dismissEditor(() => {
        const scope = route === 'activity' || route === 'cards' || route === 'card-analytics' ? filters : undefined
        if (route === view.route && JSON.stringify(scope ?? {}) === JSON.stringify(view.filters ?? {})) {
          setMore(false)
          window.scrollTo(0, 0)
          return
        }
        const next = screenHistory.create(route, scope)
        screenHistory.push(next)
        changeView(next)
      }),
    )
  const open = (request: FormRequest) =>
    beforeExit(() =>
      onScreen(() => {
        refreshCalendar()
        setSelected(undefined)
        setMore(false)
        screenHistory.openEditor(view, 'form')
        const id = ++editorIndex.current
        editor.current = { id, step: 'form', saving: false }
        setForm({ id, request })
      }),
    )
  const inspect = (entry: Entry) =>
    beforeExit(() =>
      onScreen(() => {
        setForm(undefined)
        setMore(false)
        screenHistory.openEditor(view, 'detail')
        const id = ++editorIndex.current
        editor.current = { id, step: 'detail', saving: false }
        setSelected({ id, entry })
      }),
    )
  const lock = () =>
    beforeExit(() =>
      dismissEditor(() => {
        if (ledger.adapter instanceof VaultAdapter) ledger.adapter.lock()
        else leave()
      }),
    )
  const reportSaved = (text?: string) => {
    if (!screenHistory.current) return
    setNotice(text ? { id: ++noticeIndex.current, text } : undefined)
    if (demo) setRev((n) => n + 1)
  }
  const finishEditor = (id: number, text?: string) => {
    if (editor.current?.id === id) dismissEditor()
    reportSaved(text)
  }
  const props: ScreenProps | undefined = data
    ? {
        data,
        ledger,
        month,
        day,
        demo,
        rev,
        todayForAction: refreshCalendar,
        workspaceRead,
        initialFilters,
        remindersFailed,
        navigate,
        open,
        inspect,
        saved: reportSaved,
      }
    : undefined
  const current = nav.find((i) => i.id === route)!
  const active = routeGroup(route)
  const mainRef = useRef<HTMLElement>(null)
  const previousView = useRef(view)
  useLayoutEffect(() => {
    const main = mainRef.current
    if (!main || previousView.current === view) return
    previousView.current = view
    main.focus({ preventScroll: true })
    return restoreScreenScroll(main, view.scroll)
  }, [view])
  const Current = route !== 'settings' ? screens[route] : null
  const auxiliary = () => setMore(true)
  const closeEditor = () => beforeExit(dismissEditor)
  const editorLoading = (
    <Modal title={form ? 'Opening the form…' : 'Opening entry details…'} close={closeEditor} className="editor-loading">
      <div className="entry-form">
        {!props && workspaceRead.error ? <ReadNotice read={workspaceRead} /> : <p role="status">Loading the editor…</p>}
      </div>
    </Modal>
  )
  return (
    <div
      className={'app-shell ' + (form?.request.kind === 'entry' && form.id !== failedFormId ? 'has-entry-desk' : '')}
    >
      <a
        className="skip-link"
        href="#book-content"
        onClick={(event) => {
          event.preventDefault()
          mainRef.current?.focus()
        }}
      >
        Skip to content
      </a>
      <aside className="sidebar">
        <button className="app-brand" onClick={() => navigate('overview')} aria-label="Spendfolio, Today">
          <Mark />
          <span>
            Spendfolio<small>MONEY BOOK</small>
          </span>
        </button>
        <nav aria-label="Main navigation" className="desk-nav">
          {primaryNav.map(({ id, name, Icon }) => (
            <button key={id} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
              <Icon size={18} />
              <span>{name}</span>
            </button>
          ))}
          <button onClick={auxiliary} aria-label="More sections">
            <Menu size={18} />
            <span>All tools</span>
          </button>
        </nav>
        <div className="side-end">
          <span className="secure-pip" />
          <div>
            <strong>{demo ? 'Sample book' : 'Private vault'}</strong>
            <small>{demo ? 'Synthetic data · not saved' : 'Encrypted on this device'}</small>
          </div>
          <button className="icon-button" aria-label={demo ? 'Exit sample workspace' : 'Lock vault'} onClick={lock}>
            {demo ? <ArrowLeft size={16} /> : <LockKeyhole size={16} />}
          </button>
        </div>
      </aside>
      <div className="app-content">
        <header className="topbar">
          <div className="top-identity">
            <button className="mobile-brand" onClick={() => navigate('overview')} aria-label="Spendfolio, Today">
              <Mark />
              <span>Spendfolio</span>
            </button>
            <span className="top-section">{current.name}</span>
          </div>
          <div className="top-actions">
            <MonthControl month={month} onMonthChange={setMonth} />
            <div className="mobile-tools">
              <button className="icon-button" aria-label="Insights" onClick={() => navigate('reports')}>
                <BarChart3 size={18} />
              </button>
              <button className="icon-button" aria-label="Vault" onClick={() => navigate('settings')}>
                <LockKeyhole size={18} />
              </button>
              <button className="icon-button" aria-label="More sections" onClick={auxiliary}>
                <Menu size={19} />
              </button>
            </div>
            <button className="button primary header-add" onClick={() => open({ kind: 'entry' })}>
              <Plus size={18} /> New entry
            </button>
          </div>
        </header>
        <main id="book-content" ref={mainRef} className={'content screen-' + route} tabIndex={-1}>
          {!props && !workspaceRead.error ? (
            <Message>Reading your ledger…</Message>
          ) : (
            <ReadNotice read={workspaceRead} loading="Working out totals…" updating="Updating ledger figures…" />
          )}
          {(form || selected) && (
            <RecoveryBoundary
              scope="editor"
              key={form ? 'form:' + form.id : 'detail:' + selected?.id}
              onClose={closeEditor}
              onFailure={form ? () => setFailedFormId(form.id) : undefined}
              onRetry={() => setFailedFormId(undefined)}
            >
              {props ? (
                <Suspense fallback={editorLoading}>
                  {form && (
                    <Forms
                      req={form.request}
                      p={props}
                      close={closeEditor}
                      after={(text) => finishEditor(form.id, text)}
                      beginSave={() => beginSave(form.id)}
                      saving={savingEditorId === form.id}
                      discardGuard={discardGuard}
                    />
                  )}
                  {selected && !form && (
                    <Detail
                      p={{ ...props, saved: (text) => finishEditor(selected.id, text) }}
                      entry={selected.entry}
                      close={closeEditor}
                      beginSave={() => beginSave(selected.id)}
                      saving={savingEditorId === selected.id}
                    />
                  )}
                </Suspense>
              ) : (
                editorLoading
              )}
            </RecoveryBoundary>
          )}
          {props && (
            <RecoveryBoundary
              scope="screen"
              key={view.id}
              onToday={route === 'overview' ? undefined : () => navigate('overview')}
            >
              <ScreenMemory.Provider value={view.memory}>
                <div className="workspace-view" data-read-unavailable={priorRevisionUnavailable || undefined}>
                  {Current && (
                    <Suspense fallback={<Message>Opening this view…</Message>}>
                      <Current {...props} />
                    </Suspense>
                  )}
                  {route === 'settings' && (
                    <Settings p={props} lock={lock} activate={activate} appearance={appearance} />
                  )}
                </div>
              </ScreenMemory.Provider>
            </RecoveryBoundary>
          )}
          <footer className="book-footer">
            <span>
              <Mark /> Spendfolio
            </span>
            <span>{demo ? 'Sample figures only.' : 'Private by design. Stored on this device.'}</span>
          </footer>
        </main>
      </div>
      <nav className="mobile-nav" aria-label="Quick navigation">
        {primaryNav.slice(0, 4).map(({ id, name, Icon }) => (
          <button key={id} aria-current={active === id ? 'page' : undefined} onClick={() => navigate(id)}>
            <Icon size={19} />
            {name}
          </button>
        ))}
        <button className="button primary mobile-add" aria-label="New entry" onClick={() => open({ kind: 'entry' })}>
          <Plus size={19} />
          <span>Add</span>
        </button>
      </nav>
      {more && (
        <Modal close={() => setMore(false)} title="All tools" className="more-modal">
          <div className="more-list">
            {menuGroups.map(({ name, items }) => (
              <section key={name}>
                <h3>{name}</h3>
                {items.map(({ id, name, Icon }) => (
                  <button className="button secondary" key={id} onClick={() => navigate(id)}>
                    <Icon size={17} />
                    {name}
                  </button>
                ))}
              </section>
            ))}
            <button className="button secondary" onClick={lock}>
              <LockKeyhole size={17} />
              {demo ? 'Exit sample' : 'Lock vault'}
            </button>
          </div>
        </Modal>
      )}
      {discard && (
        <Modal
          title="Discard this draft?"
          role="alertdialog"
          describedBy="discard-draft-message"
          className="discard-dialog"
          close={() => setDiscard(null)}
        >
          <div className="discard-body">
            <p id="discard-draft-message">Your unsaved changes will be lost.</p>
            <div className="discard-actions">
              <button
                type="button"
                className="button secondary"
                data-dialog-initial-focus
                onClick={() => setDiscard(null)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="button danger"
                onClick={() => {
                  setDiscard(null)
                  discard()
                }}
              >
                Discard
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="app-save-status" role="status" aria-atomic="true">
        {notice && (
          <div className="toast" key={notice.id}>
            <ShieldCheck size={18} aria-hidden="true" />
            {notice.text}
          </div>
        )}
      </div>
    </div>
  )
}
