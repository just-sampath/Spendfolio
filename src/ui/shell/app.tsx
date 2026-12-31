import { DiscardDraft } from '../shared/components/discard-dialog'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BarChart3, LockKeyhole, Menu, Plus, ShieldCheck } from 'lucide-react'
import { restorableUntil } from '../../domain/journal-operations'
import type { Filters } from '../../data/queries'
import { Ledger } from '../../data/repository'
import { VaultAdapter, vaultExists } from '../../data/vault'
import { errorText } from '../shared/errors'
import { Mark } from '../shared/components/panels'
import { Button } from '../shared/components/button'
import { Modal } from '../shared/components/dialog'
import { ReadNotice, useRead } from '../shared/components/reading'
import { MonthControl } from '../shared/components/month-control'
import { useAppearance, useVisualViewport } from '../shared/appearance'
import { RecoveryBoundary, loadView } from '../shared/components/recovery-boundary'
import { ScreenMemory } from '../shared/screen-history'
import type { Route, ScreenProps } from '../shared/types'
import { Gate } from './unlock'
import { screens, primaryNav, menuGroups } from './screens'
import { Forms, Detail, warmEditorAtIdle } from './editor-module'
import { loadWorkspace } from './load-workspace'
import { useBookCalendar } from './use-book-calendar'
import { useNavigation } from './use-navigation'
import { useEditor } from './use-editor'
import { useIdleLock } from './use-idle-lock'
import { useNotice } from './use-notice'
import { useReminders } from './use-reminders'

const Settings = lazy(() =>
  loadView(async () => ({ default: (await import('../features/settings/settings')).Settings })),
)

interface Session {
  ledger: Ledger
  demo: boolean
  key: number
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
  const consult = useCallback(() => {
    vaultExists()
      .then(setExisting)
      .catch((e) => {
        setGateError(errorText(e))
        setExisting(false)
      })
  }, [])
  useEffect(consult, [consult])
  function activate(adapter: VaultAdapter) {
    openedVault.current?.lock(false)
    openedVault.current = adapter
    setExisting(true)
    setSession({ ledger: new Ledger(adapter), demo: false, key: ++serial.current })
  }
  // The idle lock starts its timer again whenever this changes, so it stays the same between redraws.
  const leave = useCallback(() => {
    openedVault.current = undefined
    setSession(undefined)
    consult()
  }, [consult])
  if (session)
    return <MoneyBook key={session.key} session={session} leave={leave} activate={activate} appearance={appearance} />
  if (existing === undefined) return <Message>Opening your money book…</Message>
  return (
    <Gate
      exists={existing}
      initialProblem={gateError}
      activate={activate}
      sample={async () => {
        const { demoBook } = await import('../../data/demo')
        const ledger = await demoBook()
        setSession({ ledger, demo: true, key: ++serial.current })
      }}
    />
  )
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
  const [more, setMore] = useState(false)
  const closeMenu = () => setMore(false)
  const navigation = useNavigation(month, day, setMonth, closeMenu)
  const { screenHistory, view, showScreen, mainRef } = navigation
  const { route, filters: initialFilters } = view
  const [rev, setRev] = useState(0)
  const { notice, showNotice } = useNotice()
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
  const reportSaved = (text?: string) => {
    if (!screenHistory.current) return
    showNotice(text)
    if (demo) setRev((n) => n + 1)
  }
  const {
    form,
    selected,
    failedFormId,
    setFailedFormId,
    savingEditorId,
    discardGuard,
    discard,
    setDiscard,
    beginSave,
    beforeExit,
    dismissEditor,
    open,
    inspect,
    finishEditor,
    closeEditor,
  } = useEditor(navigation, refreshCalendar, closeMenu, reportSaved)
  const shouldWarmEditor = route === 'overview' && Boolean(snapshot) && !form && !selected
  useEffect(() => {
    if (shouldWarmEditor) return warmEditorAtIdle()
  }, [shouldWarmEditor])
  useIdleLock(ledger, leave, setRev)
  const remindersFailed = useReminders(demo, data, day)
  const navigate = (route: Route, filters?: Filters) =>
    beforeExit(() => dismissEditor(() => showScreen(route, filters)))
  const lock = () =>
    beforeExit(() =>
      dismissEditor(() => {
        if (ledger.adapter instanceof VaultAdapter) ledger.adapter.lock()
        else leave()
      }),
    )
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
  const current = screens[route]
  const active = current.under ?? route
  const Current = current.View
  const auxiliary = () => setMore(true)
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
        <Button tone="bare" className="app-brand" onClick={() => navigate('overview')} aria-label="Spendfolio, Today">
          <Mark />
          <span>
            Spendfolio<small>MONEY BOOK</small>
          </span>
        </Button>
        <nav aria-label="Main navigation" className="desk-nav">
          {primaryNav.map(({ id, name, Icon }) => (
            <Button tone="bare" key={id} onClick={() => navigate(id)} aria-current={active === id ? 'page' : undefined}>
              <Icon size={18} />
              <span>{name}</span>
            </Button>
          ))}
          <Button tone="bare" onClick={auxiliary} aria-label="More sections">
            <Menu size={18} />
            <span>All tools</span>
          </Button>
        </nav>
        <div className="side-end">
          <span className="secure-pip" />
          <div>
            <strong>{demo ? 'Sample book' : 'Private vault'}</strong>
            <small>{demo ? 'Synthetic data · not saved' : 'Encrypted on this device'}</small>
          </div>
          <Button tone="icon" aria-label={demo ? 'Exit sample workspace' : 'Lock vault'} onClick={lock}>
            {demo ? <ArrowLeft size={16} /> : <LockKeyhole size={16} />}
          </Button>
        </div>
      </aside>
      <div className="app-content">
        <header className="topbar">
          <div className="top-identity">
            <Button
              tone="bare"
              className="mobile-brand"
              onClick={() => navigate('overview')}
              aria-label="Spendfolio, Today"
            >
              <Mark />
              <span>Spendfolio</span>
            </Button>
            <span className="top-section">{current.name}</span>
          </div>
          <div className="top-actions">
            <MonthControl month={month} onMonthChange={setMonth} />
            <div className="mobile-tools">
              <Button tone="icon" aria-label="Insights" onClick={() => navigate('reports')}>
                <BarChart3 size={18} />
              </Button>
              <Button tone="icon" aria-label="Vault" onClick={() => navigate('settings')}>
                <LockKeyhole size={18} />
              </Button>
              <Button tone="icon" aria-label="More sections" onClick={auxiliary}>
                <Menu size={19} />
              </Button>
            </div>
            <Button tone="primary" className="header-add" onClick={() => open({ kind: 'entry' })}>
              <Plus size={18} /> New entry
            </Button>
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
                      p={{
                        data: props.data,
                        ledger,
                        month,
                        day,
                        demo,
                        rev,
                        open,
                        inspect,
                        todayForAction: refreshCalendar,
                      }}
                      close={closeEditor}
                      after={(text) => finishEditor(form.id, text)}
                      beginSave={() => beginSave(form.id)}
                      saving={savingEditorId === form.id}
                      discardGuard={discardGuard}
                    />
                  )}
                  {selected && !form && (
                    <Detail
                      ledger={ledger}
                      rev={rev}
                      day={day}
                      demo={demo}
                      data={props.data}
                      inspect={inspect}
                      open={open}
                      navigate={navigate}
                      saved={(text) => finishEditor(selected.id, text)}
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
                  <Suspense fallback={<Message>Opening this view…</Message>}>
                    {Current && <Current {...props} />}
                    {route === 'settings' && (
                      <Settings
                        ledger={ledger}
                        day={day}
                        demo={demo}
                        data={props.data}
                        remindersFailed={remindersFailed}
                        open={open}
                        saved={reportSaved}
                        lock={lock}
                        activate={activate}
                        appearance={appearance}
                      />
                    )}
                  </Suspense>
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
          <Button tone="bare" key={id} aria-current={active === id ? 'page' : undefined} onClick={() => navigate(id)}>
            <Icon size={19} />
            {name}
          </Button>
        ))}
        <Button tone="primary" className="mobile-add" aria-label="New entry" onClick={() => open({ kind: 'entry' })}>
          <Plus size={19} />
          <span>Add</span>
        </Button>
      </nav>
      {more && (
        <Modal close={() => setMore(false)} title="All tools" className="more-modal">
          <div className="more-list">
            {menuGroups.map(({ name, items }) => (
              <section key={name}>
                <h3>{name}</h3>
                {items.map(({ id, name, Icon }) => (
                  <Button key={id} onClick={() => navigate(id)}>
                    <Icon size={17} />
                    {name}
                  </Button>
                ))}
              </section>
            ))}
            <Button onClick={lock}>
              <LockKeyhole size={17} />
              {demo ? 'Exit sample' : 'Lock vault'}
            </Button>
          </div>
        </Modal>
      )}
      {discard && (
        <DiscardDraft
          keep={() => setDiscard(null)}
          discard={() => {
            setDiscard(null)
            discard()
          }}
        />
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
