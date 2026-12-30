import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpFromLine, BarChart3, Bell, BookOpen, CalendarDays,
  ClipboardList, CreditCard, Database, Globe2, Landmark,
  LayoutGrid, LockKeyhole, Menu, Plus, Repeat2, Settings2, Shield, ShieldCheck, Tags, Users, Wallet, Moon, Sun, Monitor,
} from 'lucide-react'
import type { Budget, Deletion, Entry, Holding, Plan, Project, Reserve, Reversed, Rewards, RewardProgram, Statement, Subscription, Template } from '../../domain/model'
import { dateName, monthEnd, today, trailingSixMonths } from '../../domain/math'
import { restorableUntil } from '../../domain/journal-operations'
import type { Filters } from '../../data/queries'
import {monthRolls,queryEvents} from '../../data/queries'
import { Ledger } from '../../data/repository'
import { BackupCheckError, createVault, restoreVault, unlockVault, unlockVaultQuick, quickUnlockStatus, VaultAdapter, vaultExists } from '../../data/vault'
import { DEMO_DATE, DEMO_MONTH, demoBook } from '../../data/demo'
import { Badge, download, Empty, errorText, Field, Mark, Modal, Panel, ReadNotice, Section, useRead } from '../shared/components/common'
import { StatementImportPreferences } from '../features/statements/statement-settings'
import { Overview } from '../features/overview/overview'
import { MonthControl } from '../shared/components/month-control'
import { Planning } from '../features/planning/planning'
import { appearanceModes, useAppearance, useVisualViewport } from '../shared/appearance'
import { arrange } from '../shared/arrange'
import { idleGuard } from './idle'
import { offlineState, standaloneMode, startOffline, watchOffline, watchStandalone } from '../shared/offline'
import type { OfflineState } from '../shared/offline'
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
import { activeDialog, requestDialogClose, restoreScreenScroll, ScreenHistory, ScreenMemory } from '../shared/screen-history'
import type { EditorStep, ScreenFrame } from '../shared/screen-history'
import { Subscriptions } from '../features/planning/subscriptions'
import type { FormRequest, Route, ScreenProps, Workspace } from '../shared/types'

const CardAnalytics=lazy(()=>loadView(()=>import('../features/cards/card-analytics')))
let editorModule:Promise<typeof import('../features/entries/forms')>|undefined
function loadEditorModule(){
  return editorModule??=import('../features/entries/forms').catch(error=>{
    editorModule=undefined
    throw error
  })
}
const Forms=lazy(()=>loadView(loadEditorModule))
const Detail=lazy(()=>loadView(async()=>({default:(await loadEditorModule()).Detail})))

function warmEditorAtIdle(){
  if(editorModule)return
  const warm=()=>{
    loadEditorModule().catch(()=>{
      // Optional warmup: only a requested editor reports a load error.
    })
  }
  if(typeof window.requestIdleCallback==='function'&&typeof window.cancelIdleCallback==='function'){
    const task=window.requestIdleCallback(warm)
    return ()=>window.cancelIdleCallback(task)
  }
  const task=window.setTimeout(warm,250)
  return ()=>window.clearTimeout(task)
}
const nav=[
  {id:'overview',name:'Today',Icon:LayoutGrid},{id:'activity',name:'Activity',Icon:BookOpen},
  {id:'accounts',name:'Accounts',Icon:Wallet},{id:'cards',name:'Credit cards',Icon:CreditCard},
  {id:'people',name:'Shared money',Icon:Users},{id:'projects',name:'Trips & projects',Icon:Globe2},
  {id:'planning',name:'Plans',Icon:CalendarDays},{id:'plans',name:'Plans & EMIs',Icon:CalendarDays},{id:'subscriptions',name:'Subscriptions',Icon:Repeat2},
  {id:'holdings',name:'Holdings',Icon:Landmark},{id:'budgets',name:'Budgets & reserves',Icon:ClipboardList},
  {id:'reports',name:'Insights',Icon:BarChart3},{id:'card-analytics',name:'Card analytics',Icon:BarChart3},{id:'settings',name:'Vault',Icon:Settings2},
] as const
const primaryIds:Route[]=['overview','activity','accounts','planning','reports','settings']
const primaryNav=primaryIds.map(id=>nav.find(item=>item.id===id)!)
const routeGroup=(route:Route):Route=>route==='cards'||route==='holdings'||route==='card-analytics'?'accounts':['people','projects','plans','subscriptions','budgets'].includes(route)?'planning':route
const menuGroups=[
  {name:'Book',items:nav.filter(n=>['overview','activity','accounts','cards','holdings'].includes(n.id))},
  {name:'Plan ahead',items:nav.filter(n=>['planning','projects','people','plans','subscriptions','budgets'].includes(n.id))},
  {name:'Review & protect',items:nav.filter(n=>n.id==='reports'||n.id==='card-analytics'||n.id==='settings')},
]
interface Session { ledger:Ledger; demo:boolean; key:number }
interface EditorVisit { id:number; step:EditorStep; saving:boolean }
const Message=({children}:{children:string})=><div className="wait-screen" role="status"><Mark/>{children}</div>
const deviceErrorText=(e:unknown)=>e instanceof DOMException?'Device verification could not complete. Use your passphrase or try again.':errorText(e)

export function App(){
  const [session,setSession]=useState<Session>(),[existing,setExisting]=useState<boolean>(),[gateError,setGateError]=useState('')
  const serial=useRef(0), openedVault=useRef<VaultAdapter|undefined>(undefined)
  // A whole-app fault unmounts the owning session. Release its local key too.
  useEffect(()=>()=>openedVault.current?.lock(false),[])
  const appearance=useAppearance()
  useVisualViewport()
  const consult=()=>vaultExists().then(setExisting).catch(e=>{setGateError(errorText(e));setExisting(false)})
  useEffect(()=>{void consult()},[])
  function activate(adapter:VaultAdapter){
    openedVault.current?.lock(false)
    openedVault.current=adapter
    setExisting(true);setSession({ledger:new Ledger(adapter),demo:false,key:++serial.current})
  }
  const leave=()=>{openedVault.current=undefined;setSession(undefined);void consult()}
  if(session)return <MoneyBook key={session.key} session={session} leave={leave} activate={activate} appearance={appearance}/>
  if(existing===undefined)return <Message>Opening your money book…</Message>
  return <Gate exists={existing} initialProblem={gateError} activate={activate} sample={async()=>{const ledger=await demoBook();setSession({ledger,demo:true,key:++serial.current})}}/>
}

function Gate({exists,initialProblem,activate,sample}:{exists:boolean;initialProblem:string;activate:(adapter:VaultAdapter)=>void;sample:()=>Promise<void>}){
  const [mode,setMode]=useState<'vault'|'restore'>('vault'),[problem,setProblem]=useState(initialProblem),[busy,setBusy]=useState(false)
  const [progress,setProgress]=useState(0),[phase,setPhase]=useState('checking');const pending=useRef(false),restoreCancel=useRef<AbortController|undefined>(undefined)
  const [quick,setQuick]=useState<{enrolled:boolean;available:boolean}>(),[quickBusy,setQuickBusy]=useState(false)
  const quickCancel=useRef<AbortController|undefined>(undefined)
  useEffect(()=>{
    let alive=true
    const refresh=()=>{if(exists&&mode==='vault')void quickUnlockStatus().then(v=>{if(alive)setQuick(v)}).catch(()=>{if(alive)setQuick(undefined)})}
    refresh();window.addEventListener('focus',refresh)
    return()=>{alive=false;window.removeEventListener('focus',refresh)}
  },[exists,mode])
  useEffect(()=>{
    const cancel=()=>quickCancel.current?.abort()
    window.addEventListener('pagehide',cancel)
    return()=>{window.removeEventListener('pagehide',cancel);cancel()}
  },[])
  async function deviceUnlock(){
    if(pending.current||!exists||mode!=='vault'||!quick?.enrolled||!quick.available)return
    const controller=new AbortController();quickCancel.current=controller
    pending.current=true;setBusy(true);setQuickBusy(true);setProblem('')
    try{
      const adapter=await unlockVaultQuick(controller.signal)
      if(controller.signal.aborted||quickCancel.current!==controller){adapter.lock(false);return}
      activate(adapter)
    }catch(e){
      if(quickCancel.current===controller){
        setProblem(controller.signal.aborted?'Device unlock cancelled. Use your passphrase or try again.':deviceErrorText(e))
        void quickUnlockStatus().then(setQuick).catch(()=>setQuick(undefined))
      }
    }finally{
      if(quickCancel.current===controller){quickCancel.current=undefined;pending.current=false;setBusy(false);setQuickBusy(false)}
    }
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(pending.current)return
    const f=new FormData(e.currentTarget);const pass=String(f.get('passphrase')??'')
    pending.current=true;setBusy(true);setProblem('')
    try{
      if(!crypto.subtle)throw new Error('The vault requires HTTPS or localhost.')
      if(mode==='restore'){
        const file=f.get('backup')
        if(!(file instanceof File)||!file.size)throw new Error('Choose a Spendfolio backup file.')
        restoreCancel.current=new AbortController();activate(await restoreVault(file,pass,f.has('replace'),setProgress,{signal:restoreCancel.current.signal,onPhase:setPhase}))
      }else if(exists)activate(await unlockVault(pass))
      else{
        if(pass!==f.get('confirmation'))throw new Error('The passphrases do not match.')
        activate(await createVault(pass))
      }
    }catch(e){setProblem(errorText(e));pending.current=false;setBusy(false)}
  }
  const tryDemo=async()=>{if(pending.current)return;pending.current=true;setProblem('');setBusy(true);try{await sample()}catch(e){setProblem(errorText(e));pending.current=false;setBusy(false)}}
  return <main className={'gate '+(exists&&mode==='vault'?'gate-locked':'')}>
    <section className="gate-art" aria-label="Local money book"><div className="gate-brand"><Mark/><span>Spendfolio<small>THE PRIVATE MONEY BOOK</small></span></div>
      <div className="gate-statement"><p className="eyebrow"><span className="paper-index">01</span> YOUR LEDGER, IN YOUR HANDS</p><h2>A place for<br/>every rupee.</h2><p>Spending, card bills and money shared with friends. Your books stay with you.</p></div>
      <ul className="gate-promises"><li><LockKeyhole size={17}/> Encrypted on this device</li><li><Database size={17}/> Backups you control</li><li><ShieldCheck size={17}/> No account or sync</li></ul></section>
    <div className="gate-controls">
      <div className="gate-mini"><Mark/> Spendfolio</div>
      <div className="gate-form"><span className="squared gate-symbol"><LockKeyhole size={23}/></span>
        <p className="eyebrow">ON THIS DEVICE</p><h1>{mode==='restore'?'Restore a money book':exists?'Spendfolio is locked':'Create your private book'}</h1>
        <p>{mode==='restore'?'Use the passphrase that protected this backup.':exists?'Your book is encrypted on this device.':'Choose a passphrase for your encrypted vault. No sign-up needed.'}</p>
        <form className="form-grid" onSubmit={submit}>
          {mode==='restore'&&<Field label="Encrypted backup" wide><input type="file" name="backup" accept=".spendfolio,application/x-spendfolio" required/></Field>}
          <Field label={mode==='restore'?'Backup passphrase':'Vault passphrase'} wide><input name="passphrase" type="password" minLength={12} maxLength={1024} required autoComplete={exists&&mode==='vault'?'current-password':'new-password'} placeholder="At least 12 characters"/></Field>
          {mode==='vault'&&!exists&&<Field label="Confirm passphrase" wide><input type="password" name="confirmation" minLength={12} required autoComplete="new-password"/></Field>}
          {mode==='restore'&&exists&&<label className="check wide"><input type="checkbox" name="replace" required/> Replace this browser’s existing vault with the backup</label>}
          {problem&&<p className="notice error wide" role="alert">{problem}</p>}
          <button className="button primary wide" type="submit" disabled={busy}>{busy?(quickBusy?'Waiting for device unlock…':mode==='restore'?(phase==='rebuilding'?'Checking journal and indexes…':phase==='activating'?'Activating verified vault…':progress?'Checking '+progress+' records…':'Opening archive…'):'One moment…'):(mode==='restore'?'Restore securely':exists?'Unlock vault':'Create private vault')}<ArrowRight size={17}/></button>
          {busy&&mode==='restore'&&phase!=='activating'&&<button type="button" className="button secondary wide" onClick={()=>restoreCancel.current?.abort()}>Cancel recovery</button>}
        </form>
        {mode==='vault'&&exists&&quick?.enrolled&&quick.available&&<div className="form-grid">
          <button type="button" className="button secondary wide" disabled={busy} onClick={deviceUnlock}><LockKeyhole size={17}/> Quick unlock</button>
          <p className="caption wide">Verify with your fingerprint, face or device PIN, depending on your device. Your passphrase still works.</p>
        </div>}
        {mode==='vault'&&exists&&quick?.enrolled&&!quick.available&&<p className="caption">Quick unlock is unavailable right now. Use your passphrase.</p>}
        {quickBusy&&<button type="button" className="button secondary wide" onClick={()=>quickCancel.current?.abort()}>Cancel device unlock</button>}
        <small className="security-explain"><Shield size={15}/> No passphrase recovery. Keep an encrypted backup: clearing browser data or switching browsers won’t carry your vault over.</small>
        <div className="gate-actions">
          <button className="text-button" disabled={busy} onClick={()=>{setMode(mode==='vault'?'restore':'vault');setProblem('')}}>{mode==='vault'?'Restore a backup':'Back to vault'}</button>
          <button className="button secondary" disabled={busy} onClick={tryDemo}>Explore with sample data <ArrowRight size={16}/></button>
        </div>
      </div>
    </div>
  </main>
}

async function loadWorkspace(ledger:Ledger,month:string):Promise<Workspace>{return ledger.snapshot('workspace:'+month,async()=>{
  const [accounts,catalog,recent,statements,rewards,rewardPrograms,plans,projects,holdings,subscriptions,reserves,budgets,templates,reversed,deletions]=await Promise.all([
    ledger.accounts(),ledger.book(),queryEvents(ledger,{from:month+'-01',through:monthEnd(month)}),ledger.list<Statement>('statement'),ledger.list<Rewards>('reward'),ledger.list<RewardProgram>('reward-program'),ledger.list<Plan>('plan'),
    ledger.list<Project>('project'),ledger.list<Holding>('holding'),ledger.list<Subscription>('subscription'),ledger.list<Reserve>('reserve'),
    ledger.list<Budget>('budget'),ledger.list<Template>('template'),ledger.list<Reversed>('reversed'),ledger.list<Deletion>('deletion'),
  ])
  const months=await monthRolls(ledger,trailingSixMonths(month))
  return arrange({accounts,catalog,recent:recent.items.slice(0,10),statements,rewards,rewardPrograms,plans,projects,holdings,subscriptions,reserves,budgets,templates,months,
    voided:new Map(reversed.map(r=>[r.id.slice('reversed:'.length),r.by.endsWith(':reversal')?'corrected':'reversed'])),
    deletions:deletions.filter(d=>!d.restored).sort((a,b)=>b.day.localeCompare(a.day)||a.entry.localeCompare(b.entry))})
})}
/** Watch the next local midnight, including short or long daylight-saving days.
 * On wake or opening a form, sample the clock again rather than waiting for a timer. */
function useBookCalendar(demo:boolean){
  const [calendar,setCalendar]=useState(()=>{
    const day=demo?DEMO_DATE:today()
    return {day,month:demo?DEMO_MONTH:day.slice(0,7)}
  })
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const refresh=useCallback(function refresh():string{
    if(demo)return DEMO_DATE
    const now=new Date(),day=today(now)
    setCalendar(previous=>previous.day===day?previous:{
      day,month:previous.month===previous.day.slice(0,7)?day.slice(0,7):previous.month,
    })
    clearTimeout(timer.current)
    const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1)
    timer.current=setTimeout(refresh,midnight.getTime()-now.getTime())
    return day
  },[demo])
  useEffect(()=>{
    if(demo)return
    refresh()
    window.addEventListener('focus',refresh)
    window.addEventListener('pageshow',refresh)
    document.addEventListener('visibilitychange',refresh)
    return()=>{
      clearTimeout(timer.current)
      window.removeEventListener('focus',refresh)
      window.removeEventListener('pageshow',refresh)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[demo,refresh])
  const setMonth=(month:string)=>setCalendar(previous=>previous.month===month?previous:{...previous,month})
  return {...calendar,setMonth,refresh}
}
const screens={overview:Overview,activity:Activity,accounts:Accounts,cards:Cards,'card-analytics':CardAnalytics,people:People,projects:Projects,planning:Planning,plans:Plans,subscriptions:Subscriptions,holdings:Holdings,budgets:Budgets,reports:Reports}
function MoneyBook({session,leave,activate,appearance}:{session:Session;leave:()=>void;activate:(a:VaultAdapter)=>void;appearance:ReturnType<typeof useAppearance>}){
  const {ledger,demo}=session
  const {day,month,setMonth,refresh:refreshCalendar}=useBookCalendar(demo)
  const [screenHistory]=useState(()=>new ScreenHistory())
  const [view,setView]=useState(screenHistory.first)
  const {route,filters:initialFilters}=view
  const [rev,setRev]=useState(0),[notice,setNotice]=useState<{id:number;text:string}>()
  const noticeIndex=useRef(0)
  const workspaceRead=useRead(month,rev,()=>loadWorkspace(ledger,month))
  const {value:snapshot,lastValue:lastWorkspace,lastVersion}=workspaceRead
  // Keep mounted screens and drafts while reading a different month. Only the
  // selected month's completed rollups and entries may fill monthly sections.
  const data=useMemo(()=>{
    const workspace=snapshot??lastWorkspace
    if(!workspace)return
    return {...workspace,recent:snapshot?.recent??[],months:snapshot?.months??[],
      deletions:workspace.deletions.filter(deletion=>restorableUntil(deletion.day)>=day)}
  },[snapshot,lastWorkspace,day])
  // A failure after a posting cannot present the earlier revision as current.
  const priorRevisionUnavailable=(workspaceRead.loading||!!workspaceRead.error)&&lastVersion!==rev
  const [form,setForm]=useState<{id:number;request:FormRequest}>(),[selected,setSelected]=useState<{id:number;entry:Entry}>(),[more,setMore]=useState(false)
  const [failedFormId,setFailedFormId]=useState<number>()
  const [savingEditorId,setSavingEditorId]=useState<number>()
  const shouldWarmEditor=route==='overview'&&Boolean(snapshot)&&!form&&!selected
  useEffect(()=>{
    if(shouldWarmEditor)return warmEditorAtIdle()
  },[shouldWarmEditor])
  const editorIndex=useRef(0),notified=useRef(new Set<string>()),[remindersFailed,setRemindersFailed]=useState(false)
  const discardGuard=useRef<(()=>boolean)|undefined>(undefined), editor=useRef<EditorVisit|undefined>(undefined)
  const pendingEditorBack=useRef<(()=>void)|undefined>(undefined)
  const [discard,setDiscard]=useState<(()=>void)|null>(null)
  // Claim synchronously, before React renders the busy button or a file read
  // starts. All close paths consult the same editor visit, not the button.
  const beginSave=(id:number)=>{
    const visit=editor.current
    if(visit?.id!==id||visit.saving)return
    visit.saving=true
    setSavingEditorId(id)
    setDiscard(null)
    return ()=>{
      visit.saving=false
      if(editor.current===visit)setSavingEditorId(undefined)
    }
  }
  const beforeExit=(next:()=>void)=>{
    const visit=editor.current
    if(visit?.saving)return
    if(visit?.step==='form'&&discardGuard.current?.()){
      setDiscard(()=>()=>{if(editor.current===visit&&!visit.saving)next()})
    }else next()
  }
  const onScreen=(next:()=>void)=>{
    if(!screenHistory.current)return
    if(pendingEditorBack.current)pendingEditorBack.current=next
    else next()
  }
  const clearEditor=()=>{
    editor.current=undefined;setForm(undefined);setSelected(undefined);setDiscard(null);setSavingEditorId(undefined)
  }
  const dismissEditor=(next?:()=>void)=>{
    if(!editor.current){if(next)onScreen(next);return}
    clearEditor()
    if(screenHistory.current?.editor){
      pendingEditorBack.current=()=>next?.()
      history.back()
    }else next?.()
  }
  const captureView=()=>{
    view.scroll=window.scrollY
    view.month={value:month,day}
  }
  const changeView=(next:ScreenFrame)=>{
    if(next===view)return
    captureView()
    if(next.month){
      const followedToday=next.month.value===next.month.day.slice(0,7)
      setMonth(followedToday?day.slice(0,7):next.month.value)
    }
    setView(next);setMore(false)
  }
  useLayoutEffect(()=>{
    const stopHistory=screenHistory.start()
    const keepPending=(event:BeforeUnloadEvent)=>{
      if(editor.current?.saving){event.preventDefault();event.returnValue=''}
    }
    window.addEventListener('beforeunload',keepPending)
    return()=>{
      editor.current=undefined
      pendingEditorBack.current=undefined
      window.removeEventListener('beforeunload',keepPending)
      stopHistory()
    }
  },[screenHistory])
  useLayoutEffect(()=>{
    const back=(event:PopStateEvent)=>{
      const destination=screenHistory.follow(event.state)
      const completeClose=pendingEditorBack.current
      if(completeClose){
        pendingEditorBack.current=undefined
        if(!destination)screenHistory.ignoreUnknown(view)
        completeClose()
        return
      }
      const activeEditor=editor.current
      const dialog=activeDialog()
      if(activeEditor){
        if(activeEditor.saving){
          screenHistory.rearm(view,activeEditor.step,destination)
          return
        }
        if(discard||dialog?.parentElement?.closest('dialog:modal')){
          screenHistory.rearm(view,activeEditor.step,destination)
          if(discard)setDiscard(null)
          else if(dialog)requestDialogClose(dialog)
          return
        }
        if(activeEditor.step==='form'&&discardGuard.current?.()){
          screenHistory.rearm(view,'form',destination)
          setDiscard(()=>()=>{if(editor.current===activeEditor&&!activeEditor.saving)dismissEditor()})
          return
        }
        clearEditor()
      }else if(dialog&&destination?.frame!==view){
        // A screen-owned statement dialog can have an unsaved draft too.
        // Let its existing close guard decide before leaving this screen.
        screenHistory.rearm(view,undefined,destination)
        requestDialogClose(dialog)
        return
      }
      if(!destination){screenHistory.ignoreUnknown(view);return}
      if(destination.editor)screenHistory.dropEditor(destination.frame)
      changeView(destination.frame)
    }
    window.addEventListener('popstate',back)
    return()=>window.removeEventListener('popstate',back)
  })
  useEffect(()=>{
    if(!(ledger.adapter instanceof VaultAdapter))return
    const adapter=ledger.adapter
    const unsubscribe=adapter.subscribe(locked=>{ledger.clearProjections();if(locked)leave();else setRev(v=>v+1)})
    const idle=idleGuard(()=>adapter.lock())
    // Capture runs before any button, so the tap that wakes the book cannot also act on it.
    const touch=(e:Event)=>{if(idle.touch())e.stopImmediatePropagation()}
    const wake=()=>{idle.check()}
    const timeout=setInterval(wake,15_000)
    const closePage=()=>adapter.lock(false)
    const activity=['pointerdown','keydown','touchstart'],waking=['focus','pageshow']
    for(const name of activity)window.addEventListener(name,touch,{capture:true,passive:true})
    for(const name of waking)window.addEventListener(name,wake)
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('pagehide',closePage)
    return()=>{
      unsubscribe();clearInterval(timeout);window.removeEventListener('pagehide',closePage);document.removeEventListener('visibilitychange',wake)
      for(const name of activity)window.removeEventListener(name,touch,{capture:true})
      for(const name of waking)window.removeEventListener(name,wake)
    }
  },[ledger])
  useEffect(()=>{
    if(!notice)return
    const words=notice.text.trim().split(/\s+/).length
    const duration=Math.min(12_000,Math.max(3600,1500+words*290))
    const timer=setTimeout(()=>setNotice(current=>current===notice?undefined:current),duration)
    return()=>clearTimeout(timer)
  },[notice])
  useEffect(()=>{
    if(demo||!data||reminderState()!=='on')return
    for(const s of data.subscriptions){
      const k=s.id+':'+s.next
      if(s.reminder&&s.status==='active'&&s.next<=day&&!notified.current.has(k)){
        notified.current.add(k)
        void remind('A subscription you marked for reminders is due.',k).then(shown=>setRemindersFailed(!shown))
      }
    }
  },[data,day,demo])
  const navigate=(route:Route,filters?:Filters)=>beforeExit(()=>dismissEditor(()=>{
    const scope=route==='activity'||route==='cards'||route==='card-analytics'?filters:undefined
    if(route===view.route&&JSON.stringify(scope??{})===JSON.stringify(view.filters??{})){
      setMore(false);window.scrollTo(0,0);return
    }
    const next=screenHistory.create(route,scope)
    screenHistory.push(next)
    changeView(next)
  }))
  const open=(request:FormRequest)=>beforeExit(()=>onScreen(()=>{
    refreshCalendar()
    setSelected(undefined);setMore(false)
    screenHistory.openEditor(view,'form')
    const id=++editorIndex.current
    editor.current={id,step:'form',saving:false};setForm({id,request})
  }))
  const inspect=(entry:Entry)=>beforeExit(()=>onScreen(()=>{
    setForm(undefined);setMore(false)
    screenHistory.openEditor(view,'detail')
    const id=++editorIndex.current
    editor.current={id,step:'detail',saving:false};setSelected({id,entry})
  }))
  const lock=()=>beforeExit(()=>dismissEditor(()=>{
    if(ledger.adapter instanceof VaultAdapter)ledger.adapter.lock();else leave()
  }))
  const reportSaved=(text?:string)=>{
    if(!screenHistory.current)return
    setNotice(text?{id:++noticeIndex.current,text}:undefined)
    if(demo)setRev(n=>n+1)
  }
  const finishEditor=(id:number,text?:string)=>{
    if(editor.current?.id===id)dismissEditor()
    reportSaved(text)
  }
  const props:ScreenProps|undefined=data?{data,ledger,month,day,demo,rev,todayForAction:refreshCalendar,workspaceRead,initialFilters,remindersFailed,navigate,open,inspect,saved:reportSaved}:undefined
  const current=nav.find(i=>i.id===route)!
  const active=routeGroup(route)
  const mainRef=useRef<HTMLElement>(null)
  const previousView=useRef(view)
  useLayoutEffect(()=>{
    const main=mainRef.current
    if(!main||previousView.current===view)return
    previousView.current=view
    main.focus({preventScroll:true})
    return restoreScreenScroll(main,view.scroll)
  },[view])
  const Current=route!=='settings'?screens[route]:null
  const auxiliary=()=>setMore(true)
  const closeEditor=()=>beforeExit(dismissEditor)
  const editorLoading=<Modal title={form?'Opening the form…':'Opening entry details…'} close={closeEditor} className="editor-loading">
    <div className="entry-form">{!props&&workspaceRead.error?<ReadNotice read={workspaceRead}/>:<p role="status">Loading the editor…</p>}</div>
  </Modal>
  return <div className={'app-shell '+(form?.request.kind==='entry'&&form.id!==failedFormId?'has-entry-desk':'')}>
    <a className="skip-link" href="#book-content" onClick={event=>{event.preventDefault();mainRef.current?.focus()}}>Skip to content</a>
    <aside className="sidebar">
      <button className="app-brand" onClick={()=>navigate('overview')} aria-label="Spendfolio, Today"><Mark/><span>Spendfolio<small>MONEY BOOK</small></span></button>
      <nav aria-label="Main navigation" className="desk-nav">{primaryNav.map(({id,name,Icon})=><button key={id} onClick={()=>navigate(id)} aria-current={active===id?'page':undefined}><Icon size={18}/><span>{name}</span></button>)}
        <button onClick={auxiliary} aria-label="More sections"><Menu size={18}/><span>All tools</span></button>
      </nav>
      <div className="side-end"><span className="secure-pip"/><div><strong>{demo?'Sample book':'Private vault'}</strong><small>{demo?'Synthetic data · not saved':'Encrypted on this device'}</small></div><button className="icon-button" aria-label={demo?'Exit sample workspace':'Lock vault'} onClick={lock}>{demo?<ArrowLeft size={16}/>:<LockKeyhole size={16}/>}</button></div>
    </aside>
    <div className="app-content">
      <header className="topbar">
        <div className="top-identity"><button className="mobile-brand" onClick={()=>navigate('overview')} aria-label="Spendfolio, Today"><Mark/><span>Spendfolio</span></button><span className="top-section">{current.name}</span></div>
        <div className="top-actions"><MonthControl month={month} onMonthChange={setMonth}/><div className="mobile-tools">
          <button className="icon-button" aria-label="Insights" onClick={()=>navigate('reports')}><BarChart3 size={18}/></button>
          <button className="icon-button" aria-label="Vault" onClick={()=>navigate('settings')}><LockKeyhole size={18}/></button>
          <button className="icon-button" aria-label="More sections" onClick={auxiliary}><Menu size={19}/></button>
        </div><button className="button primary header-add" onClick={()=>open({kind:'entry'})}><Plus size={18}/> New entry</button></div>
      </header>
      <main id="book-content" ref={mainRef} className={'content screen-'+route} tabIndex={-1}>
        {!props&&!workspaceRead.error?<Message>Reading your ledger…</Message>:<ReadNotice read={workspaceRead} loading="Working out totals…" updating="Updating ledger figures…"/>}
        {(form||selected)&&<RecoveryBoundary scope="editor" key={form?'form:'+form.id:'detail:'+selected?.id}
          onClose={closeEditor}
          onFailure={form?()=>setFailedFormId(form.id):undefined} onRetry={()=>setFailedFormId(undefined)}>
          {props?<Suspense fallback={editorLoading}>
            {form&&<Forms req={form.request} p={props} close={closeEditor} after={text=>finishEditor(form.id,text)} beginSave={()=>beginSave(form.id)} saving={savingEditorId===form.id} discardGuard={discardGuard}/>}
            {selected&&!form&&<Detail p={{...props,saved:text=>finishEditor(selected.id,text)}} entry={selected.entry} close={closeEditor} beginSave={()=>beginSave(selected.id)} saving={savingEditorId===selected.id}/>}
          </Suspense>:editorLoading}
        </RecoveryBoundary>}
        {props&&<RecoveryBoundary scope="screen" key={view.id} onToday={route==='overview'?undefined:()=>navigate('overview')}>
          <ScreenMemory.Provider value={view.memory}><div className="workspace-view" data-read-unavailable={priorRevisionUnavailable||undefined}>
            {Current&&<Suspense fallback={<Message>Opening this view…</Message>}><Current {...props}/></Suspense>}
            {route==='settings'&&<Settings p={props} lock={lock} activate={activate} appearance={appearance}/>}
          </div></ScreenMemory.Provider>
        </RecoveryBoundary>}
        <footer className="book-footer"><span><Mark/> Spendfolio</span><span>{demo?'Sample figures only.':'Private by design. Stored on this device.'}</span></footer>
      </main>
    </div>
    <nav className="mobile-nav" aria-label="Quick navigation">
      {primaryNav.slice(0,4).map(({id,name,Icon})=><button key={id} aria-current={active===id?'page':undefined} onClick={()=>navigate(id)}><Icon size={19}/>{name}</button>)}
      <button className="button primary mobile-add" aria-label="New entry" onClick={()=>open({kind:'entry'})}><Plus size={19}/><span>Add</span></button>
    </nav>
    {more&&<Modal close={()=>setMore(false)} title="All tools" className="more-modal"><div className="more-list">{menuGroups.map(({name,items})=><section key={name}><h3>{name}</h3>{items.map(({id,name,Icon})=><button className="button secondary" key={id} onClick={()=>navigate(id)}><Icon size={17}/>{name}</button>)}</section>)}
      <button className="button secondary" onClick={lock}><LockKeyhole size={17}/>{demo?'Exit sample':'Lock vault'}</button></div></Modal>}
    {discard&&<Modal title="Discard this draft?" role="alertdialog" describedBy="discard-draft-message" className="discard-dialog" close={()=>setDiscard(null)}>
      <div className="discard-body">
        <p id="discard-draft-message">Your unsaved changes will be lost.</p>
        <div className="discard-actions"><button type="button" className="button secondary" data-dialog-initial-focus onClick={()=>setDiscard(null)}>Keep editing</button>
          <button type="button" className="button danger" onClick={()=>{setDiscard(null);discard()}}>Discard</button></div>
      </div>
    </Modal>}
    <div className="app-save-status" role="status" aria-atomic="true">{notice&&<div className="toast" key={notice.id}><ShieldCheck size={18} aria-hidden="true"/>{notice.text}</div>}</div>
  </div>
}

const offlineText:Record<OfflineState,string>={
  checking:'Saving the app for offline use…',
  ready:'Works offline. Every app file is saved on this device.',
  missing:'Not ready for offline use. Some app files are missing from this browser.',
  failed:'Not ready for offline use. The app files could not be saved.',
  unsupported:'This browser cannot keep the app for offline use.',
  off:'Offline use is only set up in the published app.',
}
function OfflineStatus(){
  const state=useSyncExternalStore(watchOffline,offlineState)
  return <div className="device-status"><p role="status"><Badge tone={state==='ready'?'green':state==='checking'||state==='off'?'soft':'amber'}>{state==='ready'?'Offline ready':state==='checking'?'Checking':'Online only'}</Badge> {offlineText[state]}</p>
    {(state==='missing'||state==='failed')&&<button className="button small secondary" onClick={()=>void startOffline()}>Try again</button>}</div>
}
function Settings({p,lock,activate,appearance}:{p:ScreenProps;lock:()=>void;activate:(a:VaultAdapter)=>void;appearance:ReturnType<typeof useAppearance>}){
  const [operation,setOperation]=useState(''),[error,setError]=useState(''),[status,setStatus]=useState(''),[restore,setRestore]=useState(false),[unproven,setUnproven]=useState<Blob>()
  const adapter=p.ledger.adapter instanceof VaultAdapter?p.ledger.adapter:undefined
  const installed=useSyncExternalStore(watchStandalone,standaloneMode)
  const [lastBackup,setLastBackup]=useState<string>(),[capacity,setCapacity]=useState<StorageEstimate>()
  const [restorePhase,setRestorePhase]=useState('checking'),cancellation=useRef<AbortController|undefined>(undefined)
  const refresh=()=>{if(adapter){adapter.lastBackup().then(setLastBackup).catch(()=>{});navigator.storage?.estimate().then(setCapacity).catch(()=>{})}}
  useEffect(refresh,[adapter])
  const [device,setDevice]=useState<{enrolled:boolean;available:boolean}>()
  const [deviceBusy,setDeviceBusy]=useState(false)
  const deviceCancel=useRef<AbortController|undefined>(undefined)
  const deviceLive=useRef(false)
  const refreshDevice=()=>{if(adapter)void quickUnlockStatus().then(v=>{if(deviceLive.current)setDevice(v)}).catch(()=>{if(deviceLive.current)setDevice(undefined)})}
  useEffect(()=>{
    deviceLive.current=true
    refreshDevice()
    const cancel=()=>deviceCancel.current?.abort()
    const unsubscribe=adapter?.subscribe(locked=>{if(locked){deviceLive.current=false;cancel()}else refreshDevice()})
    window.addEventListener('pagehide',cancel);window.addEventListener('focus',refreshDevice)
    return()=>{deviceLive.current=false;cancel();unsubscribe?.();window.removeEventListener('pagehide',cancel);window.removeEventListener('focus',refreshDevice)}
  },[adapter])
  async function enableDevice(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!adapter||operation||deviceBusy||deviceCancel.current||!device?.available||device.enrolled)return
    const input=e.currentTarget.elements.namedItem('confirm-vault-passphrase')
    if(!(input instanceof HTMLInputElement))return
    let passphrase=input.value;input.value=''
    const controller=new AbortController();deviceCancel.current=controller
    setDeviceBusy(true);setOperation('Waiting for device verification…');setStatus('');setError('')
    try{
      const enrollment=adapter.enableQuickUnlock(passphrase,controller.signal);passphrase='';await enrollment
      if(deviceLive.current&&!controller.signal.aborted)setStatus('Device unlock enabled for this browser.')
    }catch(e){
      if(deviceLive.current)setError(controller.signal.aborted?'Device unlock cancelled. Use your passphrase or try again.':deviceErrorText(e))
    }finally{
      if(deviceCancel.current===controller){deviceCancel.current=undefined;if(deviceLive.current){setOperation('');setDeviceBusy(false);refreshDevice()}}
    }
  }
  async function disableDevice(){
    if(!adapter||operation||deviceBusy||deviceCancel.current||!device?.enrolled)return
    if(!window.confirm('Disable device unlock? Make sure you know your vault passphrase. You will need it to unlock this browser next time.'))return
    setOperation('Removing local device unlock…');setError('');setStatus('')
    try{await adapter.disableQuickUnlock();if(deviceLive.current)setStatus('Device unlock disabled for this browser.')}
    catch(e){if(deviceLive.current)setError(errorText(e))}
    finally{if(deviceLive.current){setOperation('');refreshDevice()}}
  }
  async function backup(){
    if(!adapter||operation)return
    setOperation('Preparing encrypted backup…');setError('');setStatus('');setUnproven(undefined)
    try{
      const file=await adapter.backup(n=>setOperation('Sealing '+n+' records…'),phase=>{if(phase==='checking')setOperation('Checking that this backup can be restored…')})
      download(file,'spendfolio-'+today()+'.spendfolio');refresh();setStatus('Backup saved and checked. It can be restored with your passphrase. Keep it somewhere separate from this browser.')
    }catch(e){
      if(e instanceof BackupCheckError){setUnproven(e.file);setError('This backup would not restore, so it was not saved. '+e.message.replace(/^Book integrity: /,'').replace(' Nothing was replaced.','')+' Your book on this device is unchanged.')}
      else setError(errorText(e))
    }finally{setOperation('')}
  }
  async function restoreFrom(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(operation)return
    const f=new FormData(e.currentTarget);const file=f.get('backup')
    if(!(file instanceof File)||!file.size)return
    setError('');setOperation('Starting restore…');setRestorePhase('checking');cancellation.current=new AbortController()
    try{activate(await restoreVault(file,String(f.get('passphrase')??''),f.has('replace'),n=>setOperation('Checked '+n+' records…'),{signal:cancellation.current.signal,onPhase:phase=>{setRestorePhase(phase);setOperation(phase==='rebuilding'?'Checking the full journal and rebuilding indexes…':phase==='activating'?'Activating verified generation…':'Checking archive…')}}))}
    catch(e){setError(errorText(e));setOperation('')}
  }
  async function storage(){
    setError('')
    try {
      const info=await navigator.storage.estimate()
      setCapacity(info);const saved=await navigator.storage.persist()
      const size=typeof info.usage==='number'?(info.usage/1024/1024).toFixed(1)+' MiB used by this origin. ':''
      setStatus(size+(saved?'This browser granted persistent storage. Keep a backup anyway.':'Persistent storage was not granted. Keep an up-to-date encrypted backup.'))
    }catch(e){setError(errorText(e))}
  }
  async function reminders(){
    setStatus('')
    if(reminderState()==='unsupported'){setStatus('This browser cannot show reminders. On an iPhone or iPad, add Spendfolio to the Home Screen first.');return}
    try {
      if(await Notification.requestPermission()!=='granted'){setStatus('Reminders stay off. Renewals still appear under Coming up.');return}
      setStatus(await remind('Reminders are on. A due subscription will look like this.','spendfolio-check')?'A sample reminder was sent. If you did not see it, check this device’s notification settings.':'You allowed reminders, but this browser cannot show them. Renewals still appear under Coming up.')
    }catch(e){setError(errorText(e))}
  }
  return <>
    <Section eyebrow="ON THIS DEVICE" title="Vault" description="Protect your book, control its appearance, and keep a recoverable copy."/>
    {error&&!restore&&<div className="notice error" role="alert"><p>{error}</p>{unproven&&<><p>Delete or correct the entry behind it, then export again. You can still keep this file, but do not rely on it.</p><button className="button small secondary" onClick={()=>{download(unproven,'spendfolio-'+today()+'-not-restorable.spendfolio');setUnproven(undefined)}}>Save the file anyway</button></>}</div>}
    {status&&<p className="notice" role="status">{status}</p>}
    <div className="overview-grid settings-grid">
      <Panel title="Privacy & backup" eyebrow="LOCAL VAULT">
        <p className="muted">No account, server sync or analytics. Financial records and receipts are encrypted in this browser. Clearing site data can remove your vault.</p>
        <div className="toolbar inline">
          <button className="button primary" disabled={!adapter||!!operation} onClick={backup}><ArrowDownToLine size={17}/> Export encrypted backup</button>
          <button className="button secondary" disabled={!adapter||!!operation} onClick={()=>{setError('');setRestore(true)}}><ArrowUpFromLine size={17}/> Restore</button>
          <button className="button secondary" onClick={lock}><LockKeyhole size={17}/> {adapter?'Lock vault':'Exit sample'}</button>
        </div>
        <p className="caption" role="status">{operation||'Backups use your vault passphrase. Nobody can recover a lost passphrase.'}</p>
        <p className="caption">{lastBackup?'Last backup prepared '+new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short'}).format(new Date(lastBackup)):'No backup prepared in this vault yet.'} Keep an external copy and verify you can restore it.</p>
        {adapter&&<div className="separate">
          <h3>Device unlock</h3>
          <p className="caption">Optional quick unlock with fingerprint, face or device PIN, depending on your device. Your passphrase is still required to restore backups.</p>
          <p className="caption">The wrapped vault key stays in this browser and is not included in backups or synced by Spendfolio. Your device's passkey provider may sync the credential itself. Disabling removes this browser’s encrypted unlock key, not the provider’s credential.</p>
          {device?.enrolled?<><p className="caption">{device.available?'Device unlock enabled.':'Device unlock is enrolled but not currently available. Use your passphrase.'}</p>
            <button className="button secondary" disabled={!!operation} onClick={disableDevice}>Disable device unlock</button></>:device?.available?
            <form className="form-grid" onSubmit={enableDevice}>
              <Field label="Confirm vault passphrase" wide><input type="password" name="confirm-vault-passphrase" minLength={12} maxLength={1024} required autoComplete="current-password" disabled={deviceBusy}/></Field>
              <button className="button secondary wide" type="submit" disabled={!!operation}>Enable device unlock</button>
              </form>:<p className="caption">{device?'Device unlock is not available in this browser.':'Checking device unlock availability…'}</p>}
          {deviceBusy&&<button type="button" className="button secondary" onClick={()=>deviceCancel.current?.abort()}>Cancel device unlock</button>}
        </div>}
      </Panel>
      <Panel title="Appearance & device" eyebrow="BROWSER CONTROLS">
        <fieldset className="appearance-setting"><legend>Appearance</legend><div className="segmented" role="group" aria-label="Appearance mode">{appearanceModes.map((mode,i)=>{const Icon=[Monitor,Sun,Moon][i];return <button key={mode} type="button" aria-pressed={appearance.mode===mode} onClick={()=>appearance.setMode(mode)}><Icon size={16}/>{mode.charAt(0).toUpperCase()+mode.slice(1)}</button>})}</div><p className="caption">System follows this device. This preference does not change your vault or backup.</p></fieldset>
        <OfflineStatus/>
        {!installed&&<p className="muted">To install it, use your browser’s Install app or Add to Home Screen menu.</p>}
        <div className="toolbar inline"><button disabled={p.demo} className="button secondary" onClick={storage}><Database size={16}/> Keep storage</button>
          <button className="button secondary" disabled={p.demo} onClick={reminders}><Bell size={16}/> Allow reminders</button></div>
        {capacity?.quota&&capacity.usage!==undefined&&<p className="caption">Browser estimate: {(capacity.usage/1024/1024).toFixed(1)} MiB used · {((capacity.quota-capacity.usage)/1024/1024).toFixed(0)} MiB available for this origin. Actual recovery needs room for the existing and staged vault.</p>}
        <p className="caption">{p.demo?'Reminders work in your own book.':p.remindersFailed?'This browser would not show the last reminder. Renewals still appear under Coming up.':{on:'Reminders are allowed. They appear for the subscriptions you choose, while Spendfolio is open.',off:'Reminders are off. Once allowed, they appear for the subscriptions you choose, while Spendfolio is open.',blocked:'Reminders are blocked for Spendfolio in this browser’s settings.',unsupported:installed?'This browser cannot show reminders.':'This browser cannot show reminders. On an iPhone or iPad, add Spendfolio to the Home Screen first.'}[reminderState()]} It never records a payment automatically.</p>
      </Panel>
    </div>
    <StatementImportPreferences p={p}/>
    <Panel className="separate" title="Ledger preferences" action={<button className="button secondary" onClick={()=>p.open({kind:'catalog'})}><Tags size={17}/> Edit categories &amp; suggestions</button>}>
      <div className="pill-list">{p.data.catalog.categories.filter(c=>!c.archived).map(c=><Badge key={c.id}>{c.name}</Badge>)}</div>
      <p className="caption">Personalize categories, merchant and tag suggestions. Entry details can be edited without changing any money movement.</p>
    </Panel>
    <Panel className="separate" title="Quick entry templates" action={<button className="button secondary" onClick={()=>p.open({kind:'template'})}><Plus size={17}/> New template</button>}>
      {p.data.templates.length?<ul className="simple-list">{p.data.templates.map(t=><li key={t.id}><div><strong>{t.name}</strong><small>{p.data.accounts.find(a=>a.id===t.account)?.name}</small></div><button className="button small secondary" onClick={()=>p.open({kind:'template',id:t.id})}>Edit</button><button className="text-button" onClick={()=>p.open({kind:'entry',template:t.id})}>Use <ArrowRight size={14}/></button></li>)}</ul>:<Empty title="No quick templates" description="Create a reusable entry for purchases you often repeat."/>}
    </Panel>
    {restore&&<Modal title="Restore encrypted backup" close={()=>{if(!operation)setRestore(false)}}>
      <form className="entry-form" onSubmit={restoreFrom}><p className="notice">A restore checks all encrypted records, reconstructs the journal and its indexes, and only then replaces the active vault. Export the current vault first if you want to keep it.</p>
        <div className="form-grid"><Field label="Backup file" wide><input type="file" name="backup" accept=".spendfolio" required/></Field>
          <Field label="Backup passphrase" wide><input type="password" name="passphrase" required minLength={12}/></Field>
          <label className="check wide"><input type="checkbox" name="replace" required/> Replace the current vault after verification</label></div>
        {error&&<p className="notice error" role="alert">{error}</p>}
        <div className="modal-foot"><p role="status">{operation||'Validated before changes'}</p>{operation&&restorePhase!=='activating'&&<button type="button" className="button secondary" onClick={()=>cancellation.current?.abort()}>Cancel recovery</button>}<button className="button primary" disabled={!!operation}>Verify &amp; restore</button></div>
      </form>
    </Modal>}
    <p className="caption bottom-cap">Local edition 1.0 · INR paise · {dateName(p.day,true)}</p>
  </>
}
