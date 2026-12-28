import {
  defaultCatalog, holdingKinds, liquidKinds,
} from './model'
import type {
  Account, Catalog, Claim, Command, Document, Entry, EventKind, Funding, Id, Patch,
  Project, Reader, Rollup, Statement, Subscription, Plan, Reversed, Editable, Reserve, Obligation, Holding, RewardUse, RewardProgram, Rewards, StatementCredit,
} from './model'
import { billTotal, financeCost, reconcileForecast, validateTerms } from './card-emi'
import { addMonths, addRollup, allocate, installmentDue, integer, key, label, LIMIT, money, must, sum, today, validDay, validMonth, validTime, remainingBill, remainingMinimum, principalLeft } from './math'

import { exposureChange, makeShare, openShare, shareId } from './obligations'
import { loanReserveId, reviseLoan, remainingMonths } from './loans'
import { checkRewardDebit, REWARD_LIMIT, rewardValue, validPoints, validRate, validateRewardProgram } from './rewards'

const EQUITY = '@equity'
const SPEND = '@spend'
const INCOME = '@income'
const CASHBACK = '@cashback'
const REWARD_CREDIT = '@reward-credit'
const manualActual=new Set<Command['type']>(['purchase','income','refund','cashback','reward-credit','transfer','adjustment','valuation','card-payment','lend','borrow','settle-in','settle-out','loan-draw','loan-contribution','emi-payment','emi-convert','emi-bill','emi-offset','emi-close','reversal','reconcile'])
const allKinds = [...liquidKinds, ...holdingKinds, 'card', 'loan', 'person']
const tinted = (s: string) => /^#[a-f0-9]{6}$/i.test(s)
const clone = <T>(x: T) => structuredClone(x)
const deltaAt = (map: Record<Id, number>, id: Id, delta: number) => { map[id] = sum([map[id] ?? 0, delta]) }

export function applyRollup(roll: Rollup, e: Entry): void {
  roll.entries++
  for (const key of ['income','spend','cashback','refund','cashIn','cashOut'] as const) roll[key] = sum([roll[key],e[key]])
  if(e.kind==='reward-credit')roll.rewardCredits=sum([roll.rewardCredits??0,e.amount])
  if(e.rewardUse&&(e.kind==='purchase'||e.kind==='reversal'&&e.reversalKind==='purchase'))roll.rewardSavings=sum([roll.rewardSavings??0,e.kind==='reversal'?-e.rewardUse.value:e.rewardUse.value])
  if (e.category && e.spend) deltaAt(roll.categories, e.category, e.spend)
  if (e.spend) deltaAt(roll.days, e.day, e.spend)
  for (const l of e.legs) if (!l.account.startsWith('@')) deltaAt((roll.accounts[l.account] ??= {}), e.day, l.delta)
  if (e.kind==='card-payment'||e.kind==='emi-payment') {
    const debt=e.cardPaymentTo??e.legs.find(l=>!l.account.startsWith('@')&&l.delta>0)?.account
    if(debt)deltaAt(((roll.cardPayments??={})[debt]??={}),e.day,e.amount)
  }
  if (e.project) {
    const p = roll.projects[e.project] ??= { gross:0, own:0, recovered:0, refunded:0, expected:0 }
    if (e.kind==='reversal'&&e.reversalKind==='purchase') {p.gross=sum([p.gross,-e.amount]);p.expected=sum([p.expected,-(e.amount-e.own)])}
    if (e.kind === 'purchase') { p.gross = sum([p.gross,e.amount]); p.expected = sum([p.expected,e.amount-e.own]) }
    if (e.kind === 'emi-payment' || e.kind === 'emi-bill' || e.kind === 'emi-close' || e.kind === 'card-payment') {
      const friends = sum((e.shares ?? []).map(x => x.amount))
      p.gross = sum([p.gross,e.spend]); if(!e.projectSettlements?.length)p.recovered = sum([p.recovered,friends]);
    }
    if (e.kind === 'refund') { p.refunded = sum([p.refunded,e.amount]); p.expected = sum([p.expected,-(e.amount-e.own)]) }
    if (!e.projectSettlements?.length && (e.kind === 'settle-in' || e.kind === 'settle-out')) p.recovered = sum([p.recovered, e.kind === 'settle-in' ? e.amount : -e.amount])
    p.own = sum([p.own,e.spend])
  }
  for(const allocation of e.projectSettlements??[]){
    const p=roll.projects[allocation.project]??={gross:0,own:0,recovered:0,refunded:0,expected:0}
    p.recovered=sum([p.recovered,allocation.amount])
  }
}

export async function balanceAt(r: Reader, months: string[], account: Id, close: string) {
  const rolls = await Promise.all(months.filter(m => m <= close.slice(0,7)).map(m => r.month(m)))
  return sum(rolls.flatMap(r => Object.entries(r?.accounts[account] ?? {}).filter(([day]) => day <= close).map(([,delta]) => delta)))
}

export async function planWrite(r: Reader, cmd: Command): Promise<Patch> {
  key(cmd.id); validDay(cmd.day); label(cmd.label)
  if(cmd.time!==undefined)validTime(cmd.time)
  if(cmd.manual&&(manualActual.has(cmd.type)||cmd.type==='account'&&cmd.opening!==0))must(cmd.time!==undefined,'Enter the local transaction time.')
  must(cmd.day<=today(),'Future actual postings are not allowed. Record future commitments in a schedule or subscription instead.')
  if (cmd.note) label(cmd.note, 2000)
  if (cmd.merchant) label(cmd.merchant)
  if (cmd.receipt) key(cmd.receipt)
  if (cmd.tags) { must(cmd.tags.length <= 16, 'Choose up to 16 tags.'); cmd.tags.forEach(t => label(t, 60)) }
  const docs = new Map<Id, Document>()
  let book: Catalog | undefined
  const reading = async <T extends Document>(id: Id) => (docs.get(id) as T | undefined) ?? clone(await r.document<T>(key(id)))
  const requireDoc = async <T extends Document>(id: Id, type: T['type']) => {
    const d = await reading<T>(id); must(d && d.type === type, 'A linked record is no longer available.'); return d
  }
  const put = (d: Document) => docs.set(key(d.id), d)
  const catalog = async () => book ??= (await reading<Catalog>('catalog')) ?? defaultCatalog()
  const account = async (id: Id, kinds?: string[]) => {
    const a = await requireDoc<Account>(id,'account')
    must(!a.archived, 'That account is archived.')
    if (kinds) must(kinds.includes(a.kind), 'That account cannot be used for this action.')
    return a
  }
  const project = async (id: Id | undefined) => { if (id) await requireDoc<Project>(id,'project') }
  const category = async (id: Id) => must((await catalog()).categories.some(c => c.id === id && !c.archived), 'Choose an active category.')
  const unique = <T>(items: T[], message: string) => must(items.length === new Set(items).size, message)
  const recorded = (kind: EventKind, amount: number, own = amount): Entry => ({
    id:cmd.id, day:cmd.day, ...(cmd.time!==undefined?{time:cmd.time}:{}), label:cmd.label.trim(), kind, amount, own, receipt:cmd.receipt,
    note:cmd.note?.trim(), merchant:cmd.merchant?.trim(), tags:[...new Set(cmd.tags ?? [])],
    legs:[], income:0, spend:0, cashback:0, refund:0, cashIn:0, cashOut:0,
  })
  const add = (e: Entry, account: Id, delta: number) => { if (delta) e.legs.push({ account, delta: integer(delta) }) }
  const funding = async (list: Funding[], kinds: string[]) => {
    must(list.length >= 1 && list.length <= 30, 'Choose at least one funding source (up to 30).')
    unique(list.map(f => f.account),'Choose each funding source only once.')
    await Promise.all(list.map(f => account(f.account,kinds)))
    return money(sum(list.map(f => money(f.amount))))
  }
  const pay = (e: Entry, list: Funding[]) => { e.split = list; for (const f of list) add(e, f.account, -f.amount) }
  const related=async<T extends Document>(kind:T['type'],field:string,value:Id)=>{
    const rows=r.related?await r.related<T>(kind,field,value):(await r.list<T>(kind)).filter(x=>(x as unknown as Record<string,unknown>)[field]===value)
    return [...new Map([...rows,...[...docs.values()].filter(d=>d.type===kind&&(d as unknown as Record<string,unknown>)[field]===value) as T[]].map(d=>[d.id,d])).values()]
  }
  const addObligation=async(o:Obligation)=>{
    const old=await reading<Obligation>(o.id)
    const a=await account(o.person,['person'])
    exposureChange(a,old?.remaining??0,o.remaining);put(a);put(o)
  }
  const refreshShare=async(q:Claim,s:Claim['shares'][number])=>{
    const id=shareId(q.id,s.person)
    const old=await reading<Obligation>(id)
    must(old,'This purchase share must be entered in the obligations index before settlement.')
    await addObligation({...old,remaining:q.reversed?0:openShare(s)})
  }
  const settle=async(person:Id,amount:number,incoming:boolean,reference?:Id,purchase?:Id,entry?:Entry)=>{
    let candidates:Obligation[]
    if(purchase){const id=shareId(purchase,person);must(!reference||reference===id,'The selected obligation does not belong to this purchase share.');candidates=[await requireDoc<Obligation>(id,'obligation')]}
    else if(reference)candidates=[await requireDoc<Obligation>(reference,'obligation')]
    else candidates=await related<Obligation>('obligation','person',person)
    candidates=candidates.filter(o=>o.day<=cmd.day&&o.person===person&&(incoming?o.remaining>0:o.remaining<0)).sort((a,b)=>a.day.localeCompare(b.day)||a.id.localeCompare(b.id))
    must(sum(candidates.map(o=>Math.abs(o.remaining)))>=amount,'This settlement exceeds the outstanding balance or share in that direction.')
    let left=amount
    for(const o of candidates){
      if(!left)break
      const applied=Math.min(left,Math.abs(o.remaining));left-=applied
      if(o.purchase){
        const q=await requireDoc<Claim>(o.purchase,'claim')
        const s=q.shares.find(s=>s.person===person);must(s&&!q.reversed,'This purchase share is unavailable.')
        s.settled=sum([s.settled,incoming?applied:-applied]);put(q)
        if(entry&&q.project){
          const rows=entry.projectSettlements??=[]
          const existing=rows.find(x=>x.project===q.project)
          if(existing)existing.amount=sum([existing.amount,incoming?applied:-applied])
          else rows.push({project:q.project,amount:incoming?applied:-applied})
        }
        if(entry&&candidates.length===1&&entry.kind!=='emi-payment'){entry.project=q.project;entry.linked=q.id}
      }
      await addObligation({...o,remaining:o.remaining+(incoming?-applied:applied)})
      if(entry)(entry.allocations??=[]).push({obligation:o.id,amount:incoming?applied:-applied})
    }
  }
  const rewardRows=async(card:Id)=>related<Rewards>('reward','card',card)
  const redeem=async(card:Id,points:number,mechanism:'checkout'|'statement-credit'):Promise<RewardUse>=>{
    await account(card,['card']);validPoints(points)
    const program=await requireDoc<RewardProgram>('reward-program:'+card,'reward-program')
    const configured=mechanism==='checkout'?program.checkout:program.statement
    must(configured,'Enable this redemption mechanism and enter its conversion rate first.')
    const rate=validRate(configured),value=rewardValue(rate,points)
    const minimumPoints=mechanism==='statement-credit'?program.statement!.minimumPoints:undefined
    if(minimumPoints!==undefined)must(points>=minimumPoints,'The issuer redemption threshold has not been reached.')
    checkRewardDebit(await rewardRows(card),cmd.day,points)
    return {card,points,rate,value,...(minimumPoints!==undefined?{minimumPoints}:{})}
  }
  const rewardEntry=async(use:RewardUse,kind:'checkout'|'statement-credit'|'return',entry:Entry)=>{
    const id='reward:'+entry.id;must(!(await reading<Rewards>(id)),'This reward posting already exists.')
    put({type:'reward',id,card:use.card,date:entry.day,points:kind==='return'?use.points:-use.points,note:entry.label,kind,entry:entry.id,rate:use.rate,value:use.value,...(use.minimumPoints!==undefined?{minimumPoints:use.minimumPoints}:{})})
  }
  const applyStatementCredit=async(card:Id,n:number,credit:StatementCredit|undefined,entry:Entry)=>{
    if(!credit)return
    await account(card,['card'])
    const s=await requireDoc<Statement>(credit.id,'statement')
    must(s.card===card&&s.close<=entry.day,'Choose an already-closed statement for the credited card.')
    const applied=money(credit.amount),minimum=money(credit.minimum??0,true)
    must(applied<=n&&applied<=remainingBill(s),'Issuer-confirmed credit cannot exceed the actual credit or the outstanding bill.')
    must(minimum<=applied&&minimum<=remainingMinimum(s),'Issuer-confirmed minimum-due credit cannot exceed the applied credit or outstanding minimum.')
    s.creditApplied=sum([s.creditApplied??0,applied])
    if(minimum)s.minimumCreditApplied=sum([s.minimumCreditApplied??0,minimum])
    if(s.close===entry.day)s.sameDayCredit=sum([s.sameDayCredit??0,n])
    entry.statementCredit={id:s.id,amount:applied,...(minimum?{minimum}:{})}
    put(s)
  }
  const creditClaim=async(q:Claim,n:number,day:string)=>{
    const purchase=await r.entry(q.id)
    must(purchase&&purchase.kind==='purchase'&&day>=purchase.day&&!q.reversed&&n<=q.total-q.cashback,'Linked cashback must follow an active purchase and cannot exceed its remaining paid amount.')
    q.cashback=sum([q.cashback,n]);put(q)
  }
  const allocateBill = async (card: Id, id: Id | undefined, amount: number, day: string, e:Entry) => {
    if(id){const s=await requireDoc<Statement>(id,'statement');must(s.card===card&&day>=s.close,'Choose a statement for this card which has already closed.')}
    const eligible=(await related<Statement>('statement','card',card)).filter(s=>s.close<=day).sort((a,b)=>b.close.localeCompare(a.close))
    e.statement=id??eligible[0]?.id
    for(const s of eligible){
      const applied=Math.min(remainingBill(s),amount)
      if(s.close===day)s.sameDayPayment=sum([s.sameDayPayment??0,amount])
      if(applied>0||s.close===day){
        s.paid=sum([s.paid,applied]);put(s);(e.statementAllocations??=[]).push({id:s.id,amount:applied})
      }
    }
  }
  let e: Entry | undefined

  switch (cmd.type) {
    case 'account': {
      const a = clone(cmd.account); key(a.id); label(a.name); must(a.type === 'account' && allKinds.includes(a.kind), 'Choose a valid account type.')
      if (a.institution) label(a.institution)
      if (a.lastFour) must(/^\d{4}$/.test(a.lastFour), 'Enter four digits or leave them blank.')
      if (a.kind === 'card') {
        money(a.limit ?? 0)
        for (const day of [a.cycleDay,a.dueDay]) if (day !== undefined) must(Number.isInteger(day) && day >= 1 && day <= 31, 'Cycle day must be 1–31.')
      }
      const prev = await reading<Account>(a.id)
      must(!prev || (prev.type === 'account' && a.kind === prev.kind), 'Account type cannot be changed.')
      must(!prev || cmd.opening === 0, 'Use a balance adjustment for an existing account.')
      a.balance = prev?.balance ?? 0
      if(a.kind==='person'){a.receivable=prev?.receivable??Math.max(0,a.balance);a.payable=prev?.payable??Math.max(0,-a.balance)}
      if(a.archived&&a.kind==='person')must(!a.receivable&&!a.payable,'Settle both directions of this person’s obligations before archiving.')
      if(a.archived&&a.kind==='card'){const open=(await related<Statement>('statement','card',a.id)).sort((a,b)=>b.close.localeCompare(a.close))[0];must(!open||remainingBill(open)===0,'Reconcile the latest bill before archiving.')}
      if(a.archived){
        must(a.balance===0&&cmd.opening===0,'Only zero-balance accounts can be archived.')
        must(!(await related<Reserve>('reserve','account',a.id)).some(x=>x.amount>0),'Release reserved money before archiving this account.')
        must(!(await related<Subscription>('subscription','account',a.id)).some(x=>x.status==='active'),'Pause, cancel or change the payment account of active subscriptions first.')
        must(!(await related<Plan>('plan','debt',a.id)).some(x=>x.installments.some(i=>!i.actual&&installmentDue(i)>0)&&!x.closed),'Resolve active repayment plans before archiving this account.')
        must(!(await related<Holding>('holding','account',a.id)).some(x=>x.next),'Resolve or remove future holding schedules before archiving this account.')
      }
      put(a); integer(cmd.opening, LIMIT)
      if(cmd.opening&&a.kind==='person')await addObligation({type:'obligation',id:'opening:'+cmd.id,person:a.id,source:cmd.id,day:cmd.day,label:cmd.label,kind:'opening',original:cmd.opening,remaining:cmd.opening})
      if (cmd.opening) { e = recorded('opening',Math.abs(cmd.opening)); add(e, a.id,cmd.opening); add(e,EQUITY,-cmd.opening) }
      break
    }
    case 'catalog': {
      const c = await catalog()
      if (cmd.categories) {
        must(cmd.categories.length > 0 && cmd.categories.length <= 150, 'Keep between 1 and 150 categories.')
        unique(cmd.categories.map(c => key(c.id)), 'Category identifiers must be unique.')
        for (const cat of cmd.categories) { label(cat.name,80); label(cat.icon,40); must(tinted(cat.tint), 'Choose a valid category color.') }
        for (const previous of c.categories) must(cmd.categories.some(x => x.id === previous.id), 'Archive a category to retain its history.')
        c.categories = clone(cmd.categories)
      }
      if (cmd.merchant) c.merchants = [...new Set([...c.merchants,label(cmd.merchant)])].slice(-1000)
      if (cmd.tag) c.tags = [...new Set([...c.tags,label(cmd.tag,60)])].slice(-150)
      put(c); break
    }
    case 'save': {
      const record: Editable = clone(cmd.record)
      const prev = await reading(record.id); must(!prev || prev.type === record.type, 'This identifier is already used.')
      if ('name' in record) label(record.name)
      switch(record.type) {
        case 'project':
          validDay(record.start); if (record.end) must(validDay(record.end) >= record.start, 'The end date must follow the start date.')
          must(['trip','project'].includes(record.kind) && ['open','complete'].includes(record.status) && tinted(record.color), 'Choose a valid project type or status.')
          must(record.people.length <= 30, 'A project can have up to 30 people.'); unique(record.people,'Project people must be unique.')
          await Promise.all(record.people.map(p => account(p,['person'])))
          if (record.goal !== undefined) money(record.goal, true); if (record.notes) label(record.notes,2000); break
        case 'budget': validMonth(record.month); if(record.category!=='all')await category(record.category); money(record.amount);break
        case 'reserve': {
          must(!record.loanPlan&&!(prev?.type==='reserve'&&prev.loanPlan)&&!record.id.startsWith('loan-reserve:'),'Loan contributions are released only through their linked payment.');
          const a = await account(record.account,liquidKinds); money(record.amount,true)
          const existing=await r.list<Reserve>('reserve')
          const reserved=sum(existing.filter(x=>x.id!==record.id&&x.account===a.id).map(x=>x.amount))
          must(record.amount === 0 || sum([record.amount,reserved]) <= a.balance, 'This reserve plus existing reserves exceeds the selected account balance.')
          if (record.goal !== undefined) money(record.goal); break
        }
        case 'template':
          await account(record.account,[...liquidKinds,'card']); await category(record.category); money(record.amount)
          if (record.merchant) label(record.merchant); if (record.note) label(record.note,2000)
          if (record.tags) { must(record.tags.length <= 16,'Choose up to 16 tags.'); record.tags.forEach(t=>label(t,60)) } break
        case 'subscription':
          await account(record.account,[...liquidKinds,'card']); await category(record.category); money(record.amount); validDay(record.next)
          must(['monthly','quarterly','yearly'].includes(record.cadence) && ['active','paused','cancelled'].includes(record.status), 'Choose a valid subscription cycle or status.')
          must(typeof record.reminder === 'boolean', 'Choose whether to display an app reminder.')
          record.lastPaid = (prev as Subscription | undefined)?.lastPaid
          record.anchorDay = prev?.type === 'subscription' && prev.next === record.next ? prev.anchorDay : Number(record.next.slice(-2)); break
        case 'holding':
          await account(record.account,holdingKinds); money(record.invested,true)
          record.lastPaid=prev?.type==='holding'?prev.lastPaid:undefined
          if (record.next) validDay(record.next); if (record.expected !== undefined) money(record.expected,true)
          if (record.cadence) must(['once','monthly','yearly'].includes(record.cadence), 'Choose a valid holding schedule.')
          if (record.note) label(record.note,2000); if (record.entry) must(await r.entry(key(record.entry)), 'The linked posting was not found.'); break
        default: throw new Error('Unknown record type.')
      }
      put(record); break
    }
    case 'purchase': {
      const use=cmd.redemption?await redeem(cmd.redemption.card,cmd.redemption.points,'checkout'):undefined
      const gross = cmd.funding.length?await funding(cmd.funding,[...liquidKinds,'card','loan']):0
      must(use?cmd.checkout!==undefined&&money(cmd.checkout)===sum([gross,use.value]):gross>0&&cmd.checkout===undefined,'Funding must equal checkout minus the exact reward discount; only a fully redeemed checkout can have no funding.')
      await category(cmd.category); await project(cmd.project)
      must(cmd.shares.length <= 30,'A purchase can have up to 30 friends.')
      unique(cmd.shares.map(s => s.person),'Choose each person only once.')
      await Promise.all(cmd.shares.map(s => account(s.person,['person'])))
      const friends = sum(cmd.shares.map(s => money(s.amount)))
      must(friends <= gross,'Friend shares exceed the full purchase amount.')
      if (cmd.subscription) {
        const s = await requireDoc<Subscription>(cmd.subscription,'subscription')
        must(s.status === 'active' && s.next === cmd.subscriptionDue, 'That subscription occurrence is no longer pending.')
        s.lastPaid = cmd.day
        s.next = addMonths(s.next, {monthly:1,quarterly:3,yearly:12}[s.cadence], s.anchorDay)
        put(s)
      }
      if(cmd.holding){
        const h=await requireDoc<Holding>(cmd.holding,'holding')
        await account(h.account,['insurance'])
        must(h.next&&h.next===cmd.holdingDue,'This insurance premium occurrence is no longer pending.')
        h.lastPaid=cmd.day;h.next=h.cadence&&h.cadence!=='once'?addMonths(h.next,h.cadence==='monthly'?1:12):undefined;put(h)
      }
      e = recorded('purchase',gross,gross-friends); e.spend=e.own; e.category=cmd.category; e.project=cmd.project; e.linked=cmd.subscription??cmd.holding; e.shares=cmd.shares
      pay(e,cmd.funding); add(e,SPEND,e.own)
      if(use){e.rewardUse=use;await rewardEntry(use,'checkout',e)}
      for (const s of cmd.shares) add(e,s.person,s.amount)
      const q:Claim={type:'claim',id:cmd.id,total:gross,own:e.own,ownRefunded:0,refunded:0,cashback:0,project:cmd.project,category:cmd.category,shares:cmd.shares.map(s=>({...s,refunded:0,settled:0})),funding:cmd.funding,plans:[],...(use?{rewardUse:use}:{})}
      put(q);for(const s of q.shares)await addObligation(makeShare(q,s,cmd.day,cmd.label))
      break
    }
    case 'income': {
      must(!cmd.statementCredit,'Only a confirmed issuer credit can be applied to a statement.')
      await account(cmd.account,liquidKinds); const n=money(cmd.amount); e=recorded('income',n); e.income=n
      add(e,cmd.account,n); add(e,INCOME,-n); break
    }
    case 'refund':
    case 'cashback': {
      await account(cmd.account,[...liquidKinds,'card']); const n=money(cmd.amount)
      const q = cmd.purchase ? await requireDoc<Claim>(cmd.purchase,'claim') : undefined
      e=recorded(cmd.type,n); e.linked=q?.id
      add(e,cmd.account,n)
      if (cmd.type === 'refund') {
        must(!cmd.statementCredit,'This application is only for confirmed cashback or reward credits.')
        must(q&&!q.reversed,'A refund must link to an active original purchase.')
        const original=await r.entry(q.id);must(original&&cmd.day>=original.day,'A refund cannot precede the original purchase.')
        must(n <= q.total-q.refunded,'This refund exceeds the unrefunded purchase amount.')
        const weights = [{id:'@own',weight:q.own-q.ownRefunded},...q.shares.map(s=>({id:s.person,weight:s.amount-s.refunded}))]
        let splits=allocate(n,weights)
        if(cmd.allocation){
          const parts=cmd.allocation.shares
          unique(parts.map(s=>s.person),'Choose each refund owner only once.')
          splits=new Map([['@own',money(cmd.allocation.own,true)],...parts.map(s=>[s.person,money(s.amount,true)] as [Id,number])])
          must(sum(splits.values())===n,'Refund ownership amounts must add up to the actual credit.')
          for(const [person,part] of splits)must(weights.some(w=>w.id===person&&part<=w.weight),'A refund exceeds this owner’s remaining allocation.')
        }
        e.own=splits.get('@own') ?? 0; q.ownRefunded=sum([q.ownRefunded,e.own]); q.refunded=sum([q.refunded,n])
        if(cmd.category&&cmd.category!==q.category)await category(cmd.category)
        e.project=q.project; e.category=cmd.category??q.category; e.spend=-e.own; e.refund=n; add(e,SPEND,-e.own)
        for (const s of q.shares) { const part=splits.get(s.person) ?? 0; if(part){s.refunded=sum([s.refunded,part]); add(e,s.person,-part);(e.shares??=[]).push({person:s.person,amount:part});await refreshShare(q,s)} }
        put(q)
      } else {
        if(q)await creditClaim(q,n,cmd.day)
        e.cashback=n; add(e,CASHBACK,-n);await applyStatementCredit(cmd.account,n,cmd.statementCredit,e)
      }
      break
    }
    case 'transfer': {
      const kinds=[...liquidKinds,...holdingKinds]
      await Promise.all([account(cmd.from,kinds),account(cmd.to,kinds)])
      must(cmd.from !== cmd.to,'Choose different source and destination accounts.')
      const n=money(cmd.amount); e=recorded('transfer',n); add(e,cmd.from,-n); add(e,cmd.to,n); break
    }
    case 'reconcile':
    case 'adjustment':
    case 'valuation': {
      const a=await account(cmd.account,cmd.type==='valuation'?holdingKinds:undefined)
      must(!(await related<Plan>('plan','emiAccount',a.id)).some(p=>!p.closed),'This unbilled EMI principal can only change through issuer postings.')
      const before=await balanceAt(r,(await catalog()).months,a.id,cmd.day)
      const target=cmd.type==='reconcile'?cmd.reported:cmd.amount
      integer(target,LIMIT)
      const absolute=cmd.type==='reconcile'||cmd.absolute
      if(absolute)must(a.balance===before,'Use an effective date at or after the account’s latest movement before entering an absolute balance.')
      const change=absolute?sum([target,-before]):target
      if(cmd.type==='reconcile'||cmd.type==='valuation'&&absolute)put({type:'reconciliation',mode:cmd.type==='valuation'?'valuation':'reconciliation',id:cmd.id,account:a.id,day:cmd.day,reported:target,before,change,entry:change?cmd.id:undefined,note:cmd.note??cmd.label})
      if(!change){must(cmd.type==='reconcile'||absolute,'Enter the signed change from the recorded balance.');break}
      integer(change,LIMIT)
      if(a.kind==='person')await addObligation({type:'obligation',id:'adjustment:'+cmd.id,person:a.id,source:cmd.id,day:cmd.day,label:cmd.label,kind:'adjustment',original:change,remaining:change})
      e=recorded(cmd.type==='valuation'?'valuation':'adjustment',Math.abs(change));add(e,a.id,change);add(e,EQUITY,-change);break
    }
    case 'statement': {
      const s=clone(cmd.statement);key(s.id);label(s.name);await account(s.card,['card'])
      must(validDay(s.start)<=validDay(s.close)&&s.close<=validDay(s.due)&&s.close<=today(),'Check the actual statement period and due date.')
      money(s.total,true);money(s.minimum,true);must(s.minimum<=s.total,'Minimum due cannot exceed total due.')
      must(typeof s.rounding==='boolean','Choose whether issuer rounding is explicitly confirmed.')
      const old=await reading<Statement>(s.id)
      must(!old||(old.type==='statement'&&old.card===s.card&&old.close===s.close&&sum([old.paid,old.creditApplied??0])<=s.total&&(old.minimumCreditApplied??0)<=s.minimum),'The statement has linked payments or is not editable this way.')
      must(!(await related<Statement>('statement','card',s.card)).some(x=>x.id!==s.id&&s.start<=x.close&&x.start<=s.close),'This card statement overlaps an existing billing cycle or closing date.')
      const months=(await catalog()).months,ledger=sum([await balanceAt(r,months,s.card,s.close),-(old?.sameDayPayment??0),-(old?.sameDayCredit??0)])
      const paidAfter=sum((await Promise.all(months.filter(m=>m>=s.close.slice(0,7)).map(m=>r.month(m)))).flatMap(r=>Object.entries(r?.cardPayments?.[s.card]??{}).filter(([day])=>day>s.close).map(([,n])=>n)))
      const snapshot:Statement={...s,type:'statement',ledger,paid:Math.min(s.total-(old?.creditApplied??0),Math.max(old?.paid??0,paidAfter)),roundingEntry:old?.roundingEntry,roundingDelta:old?.roundingDelta,sameDayPayment:old?.sameDayPayment,creditApplied:old?.creditApplied,minimumCreditApplied:old?.minimumCreditApplied,sameDayCredit:old?.sameDayCredit}
      const diff=s.total-Math.max(0,-ledger)
      if(s.rounding&&diff!==0&&Math.abs(diff)<=100&&ledger<=0&&s.total>=0){
        e=recorded('statement-rounding',Math.abs(diff));e.day=s.close;delete e.time;e.linked=s.id
        add(e,s.card,-diff);add(e,EQUITY,diff)
        snapshot.ledger=ledger-diff;snapshot.roundingEntry=e.id;snapshot.roundingDelta=sum([old?.roundingDelta??0,diff])
      }
      put(snapshot);break
    }
    case 'card-payment': {
      const n=await funding(cmd.funding,[...liquidKinds,'person']); await account(cmd.card,['card'])
      e=recorded('card-payment',n);e.cardPaymentTo=cmd.card; add(e,cmd.card,n); pay(e,cmd.funding); e.statement=cmd.statement
      const q=cmd.purchase ? await requireDoc<Claim>(cmd.purchase,'claim') : undefined
      for(const f of cmd.funding){
        const a=await account(f.account)
        if(a.kind!=='person')continue
        const s=q?.shares.find(s=>s.person===a.id)
        must(q&&s&&q.funding.some(x=>x.account===cmd.card),'A friend-funded card payment must link their original card purchase.')
        await settle(a.id,f.amount,true,undefined,q.id,e);(e.shares??=[]).push({person:a.id,amount:f.amount});e.linked=q.id;e.project=q.project
      }
      await allocateBill(cmd.card,cmd.statement,n,cmd.day,e); break
    }
    case 'reward-program': {
      await account(cmd.program.card,['card'])
      const program=validateRewardProgram(clone(cmd.program))
      const old=await reading<RewardProgram>(program.id);must(!old||old.type==='reward-program'&&old.card===program.card,'Invalid reward program record.')
      put(program);break
    }
    case 'reward': {
      await account(cmd.card,['card']);integer(cmd.points,REWARD_LIMIT);must(cmd.points!==0,'Enter a positive or negative points change.')
      if(cmd.kind!==undefined){must(['earn','adjust','expire'].includes(cmd.kind),'Choose a manual reward action.');must(cmd.kind==='adjust'||cmd.kind==='earn'&&cmd.points>0||cmd.kind==='expire'&&cmd.points<0,'Use a positive earn or negative expiry amount.')}
      if(cmd.points<0)checkRewardDebit(await rewardRows(cmd.card),cmd.day,-cmd.points)
      put({type:'reward',id:cmd.id,card:cmd.card,date:cmd.day,points:cmd.points,note:cmd.label.trim(),...(cmd.kind?{kind:cmd.kind}:{})});break
    }
    case 'reward-credit': {
      const use=await redeem(cmd.card,cmd.points,'statement-credit')
      must(money(cmd.amount)===use.value,'Enter the confirmed issuer credit matching the configured conversion rate.')
      e=recorded('reward-credit',use.value);e.rewardUse=use
      add(e,cmd.card,use.value);add(e,REWARD_CREDIT,-use.value)
      await applyStatementCredit(cmd.card,use.value,cmd.statementCredit,e);await rewardEntry(use,'statement-credit',e);break
    }
    case 'cashback-expectation': {
      const q=await requireDoc<Claim>(cmd.purchase,'claim'),original=await r.entry(q.id)
      must(original?.kind==='purchase'&&!q.reversed&&cmd.day>=original.day,'Choose an active purchase for the expectation.')
      if(cmd.rateBps!==undefined){integer(cmd.rateBps,10000);must(cmd.rateBps>=0,'Enter a rate from 0–100%.')}
      if(cmd.amount!==undefined){money(cmd.amount,true);must(cmd.amount<=q.total,'Expected cashback cannot exceed the net funded purchase.')}
      put({type:'cashback-expectation',id:'cashback-expectation:'+q.id,purchase:q.id,day:cmd.day,rateBps:cmd.rateBps,amount:cmd.amount});break
    }
    case 'link-cashback': {
      must(!cmd.receipt,'Linking an existing credit cannot attach a different receipt.')
      const q=await requireDoc<Claim>(cmd.purchase,'claim'),credit=await r.entry(key(cmd.credit))
      must(credit?.kind==='cashback'&&!credit.linked&&cmd.day>=credit.day,'Choose an actual, previously unlinked cashback credit.')
      await creditClaim(q,credit.amount,credit.day)
      put({type:'cashback-link',id:cmd.id,purchase:q.id,entry:credit.id,day:cmd.day})
      return {docs:[...docs.values()],entry:{...credit,linked:q.id}}
    }
    case 'borrow':
    case 'lend':
    case 'settle-in':
    case 'settle-out': {
      const p=await account(cmd.person,['person']); await account(cmd.account,liquidKinds)
      const n=money(cmd.amount); const incoming=cmd.type === 'settle-in' || cmd.type === 'borrow'
      e=recorded(cmd.type,n); e.person=p.id
      if(cmd.type==='settle-in'||cmd.type==='settle-out')await settle(p.id,n,incoming,cmd.obligation,cmd.purchase,e)
      else await addObligation({type:'obligation',id:'obligation:'+cmd.id,person:p.id,source:cmd.id,day:cmd.day,label:cmd.label,kind:cmd.type,original:incoming?-n:n,remaining:incoming?-n:n})
      add(e,cmd.account,incoming?n:-n); add(e,p.id,incoming?-n:n); break
    }
    case 'loan-draw': {
      await account(cmd.loan,['loan']); await account(cmd.account,liquidKinds)
      const n=money(cmd.amount); e=recorded('loan-draw',n); add(e,cmd.loan,-n); add(e,cmd.account,n); break
    }
    case 'loan-contribution': {
      const p=await requireDoc<Plan>(cmd.plan,'plan'),debt=await account(p.debt,['loan'])
      must(!p.cardTerms&&principalLeft(p)>0,'Choose a running non-card loan.')
      const a=await account(cmd.account,liquidKinds),n=money(cmd.amount),id=loanReserveId(p.id,a.id)
      const old=await reading<Reserve>(id)
      const earmarked=sum((await related<Reserve>('reserve','account',a.id)).filter(x=>x.loanPlan).map(x=>x.amount));must(a.balance>=earmarked,'Reconcile the receiving account; incoming contributions must remain fully reserved.')
      must(!old||old.type==='reserve'&&old.loanPlan===p.id&&old.account===a.id,'Invalid loan contribution reserve.')
      const outstanding=await r.list<Reserve>('reserve');const assigned=sum(outstanding.filter(x=>x.loanPlan===p.id).map(x=>x.amount))
      must(cmd.day>=(old?.lastLoanDay??'')&&cmd.day>=(p.loanTerms?.asOf??p.loanTerms?.effective??''),'Record contributions in actual chronological order, after the last loan update.')
      must(sum([n,assigned])<=principalLeft(p),'Contributions cannot exceed the principal still available to repay.')
      const debtPlans=new Set((await related<Plan>('plan','debt',debt.id)).map(x=>x.id))
      must(sum([n,...outstanding.filter(x=>x.loanPlan&&debtPlans.has(x.loanPlan)).map(x=>x.amount)])<=Math.max(0,-debt.balance),'Contributions cannot exceed the recorded outstanding loan.')
      put({type:'reserve',id,loanPlan:p.id,name:('Loan contributions · '+p.name).slice(0,100),account:a.id,amount:sum([old?.amount??0,n]),lastLoanDay:cmd.day})
      e=recorded('loan-contribution',n,0);e.linked=p.id;e.loanReserve={id,amount:n};add(e,a.id,n);add(e,EQUITY,-n);break
    }
    case 'loan-revise': {
      const p=await requireDoc<Plan>(cmd.plan,'plan'),debt=await account(p.debt,['loan'])
      must(!p.cardTerms&&!p.noCost&&principalLeft(p)>0,'Choose an active regular loan.')
      must(cmd.terms.effective===cmd.day&&(!cmd.terms.asOf||cmd.terms.asOf===cmd.day)&&(!p.loanTerms||cmd.day>=(p.loanTerms.asOf??p.loanTerms.effective)),'Rate changes must be recorded chronologically.')
      must(principalLeft(p)<=Math.max(0,-debt.balance),'Reconcile the loan balance before revising the forecast.')
      put({type:'schedule-revision',id:cmd.id,plan:p.id,day:cmd.day,previous:clone(p.installments),previousLoanTerms:p.loanTerms})
      reviseLoan(p,{...cmd.terms,asOf:cmd.day},principalLeft(p),cmd.id);put(p);break
    }
    case 'plan': {
      const p=clone(cmd.plan); const debt=await account(p.debt,['card','loan'])
      must(!p.loanTerms,'Create the original plan before configuring a loan forecast.');
      must(p.type==='plan' && !(await reading(p.id)),'This repayment plan already exists.')
      key(p.id); label(p.name); await project(p.project)
      if (p.person) await account(p.person,['person'])
      must(p.certainty==='exact'||p.certainty==='estimated','Label this schedule as exact or estimated.')
      must(typeof p.noCost==='boolean','Choose whether this is a no-cost EMI.')
      must(p.installments.length>0 && p.installments.length<=360,'Choose between 1 and 360 instalments.')
      unique(p.installments.map(x=>key(x.id)),'Installment identifiers must be unique.')
      let previous=''
      for (const i of p.installments) {
        must(validDay(i.due)>=previous,'Put the schedule in date order.'); previous=i.due
        money(i.principal,true); money(i.interest,true); money(i.fee,true); money(sum([i.principal,i.interest,i.fee]))
        must(i.paidPrincipal===0 && i.paidInterest===0 && i.paidFee===0,'Record actual payments after saving the schedule.')
      }
      const principal=money(sum(p.installments.map(i=>i.principal)))
      const interest=sum(p.installments.map(i=>i.interest)); money(p.subsidy,true)
      must(p.cardTerms || !p.noCost || p.subsidy>=interest,'Enter the interest offset for a no-cost EMI.')
      if(p.cardTerms){
        const t=p.cardTerms;validateTerms(t)
        must(debt.kind==='card'&&p.purchase,'Card statement mode must link the original card purchase.')
        must(!p.emiAccount&&!p.closed&&!p.offsetNet&&!p.offsetPosted,'Do not set posting state on a new quote.')
        must(t.booked===principal&&t.booking<=p.installments[0].due,'The statement schedule principal must equal booked principal.')
        if(t.offer==='upfront')must(sum([t.booked,t.offset,t.down])===t.checkout,'The checkout amount must match booked principal, down payment and upfront offset.')
        if(t.offer==='zero')must(interest===0,'True 0% rows cannot contain interest.')
        for(const i of p.installments){money(i.interestGst??0,true);money(i.feeGst??0,true);must(!i.actual,'Enter posted rows only after converting.')}
      }
      if (p.purchase) {
        const q=await requireDoc<Claim>(p.purchase,'claim')
        const financed=sum(q.funding.filter(x=>x.account===p.debt).map(x=>x.amount))
        const plans=await Promise.all(q.plans.map(id=>requireDoc<Plan>(id,'plan')))
        const allocated=sum(plans.filter(x=>x.debt===p.debt).flatMap(x=>x.installments.map(i=>i.principal)))
        must(sum([principal,allocated]) <= financed,'That debt source did not fund enough of this purchase.')
        if(p.cardTerms) {
          const t=p.cardTerms
          must(q.total===t.checkout-(t.offer==='upfront'?t.offset:0),'The linked purchase must record the net checkout price for upfront offers, or the full posted checkout for other offers.')
        }
        q.plans.push(p.id); put(q)
        if (!p.project) p.project=q.project
      } else {
        const existing=await r.list<Plan>('plan')
        const assigned=sum(existing.filter(x=>x.debt===debt.id).flatMap(x=>x.installments.map(i=>i.principal-i.paidPrincipal)))
        must(sum([principal,assigned]) <= Math.max(0,-debt.balance),'Record the debt draw first, or reduce principal already linked to a plan.')
      }
      put(p); break
    }
    case 'emi-payment': {
      const p=await requireDoc<Plan>(cmd.plan,'plan')
      must(!p.cardTerms,'Use actual issuer statement postings and a separate card payment for this plan.')
      const a=await account(p.debt,['loan','card'])
      if(cmd.loanActual){
        const t=p.loanTerms,x=cmd.loanActual;must(t&&a.kind==='loan'&&!p.cardTerms&&!cmd.statement,'Configure the loan forecast before recording a lender payment.')
        must(cmd.day>=(t.asOf??t.effective)&&cmd.installment===cmd.id+':actual','Record payments chronologically with a unique actual row.')
        must(validDay(x.next)>cmd.day,'Choose the next forecast due date after this actual payment.')
        const principal=money(x.principal,true),interest=money(x.interest,true),fee=money(x.fee,true),reserved=money(x.reserve,true)
        const n=await funding(cmd.funding,liquidKinds);must(n===sum([principal,interest,fee]),'Funding must match actual principal, interest and fees.')
        must(principal<=principalLeft(p)&&principal<=Math.max(0,-a.balance),'Principal exceeds remaining loan balance.')
        must(reserved<=principal,'Contributions can fund only the recorded principal payment.')
        let reserve:Reserve|undefined
        if(reserved){
          must(cmd.funding.length===1,'Choose the contribution’s bank account as a single funding source.')
          reserve=await requireDoc<Reserve>(loanReserveId(p.id,cmd.funding[0].account),'reserve')
          must(reserve.loanPlan===p.id&&reserve.amount>=reserved,'Not enough earmarked contributions in this account.')
          must(cmd.day>=(reserve.lastLoanDay??''),'The actual payment cannot precede its contribution receipt.')
          reserve.amount-=reserved;reserve.lastLoanDay=cmd.day;put(reserve)
        }
        put({type:'schedule-revision',id:'loan-revision:'+cmd.id,plan:p.id,day:cmd.day,previous:clone(p.installments),previousLoanTerms:t})
        const remaining=principalLeft(p)-principal,months=remainingMonths(p,x.next)
        const allReserved=await r.list<Reserve>('reserve');must(sum(allReserved.filter(x=>x.loanPlan===p.id).map(x=>x.amount))-reserved<=remaining,'Apply earmarked loan contributions before reducing the loan below their remaining balance.')
        p.installments.push({id:cmd.installment,due:cmd.day,principal,interest,fee,paidPrincipal:principal,paidInterest:interest,paidFee:fee})
        reviseLoan(p,{...t,asOf:cmd.day,first:x.next,months},remaining,cmd.id);put(p)
        e=recorded('emi-payment',n,n-reserved);e.linked=p.id;e.installment=cmd.installment;e.project=p.project;e.cardPaymentTo=a.id
        if(reserve)e.loanReserve={id:reserve.id,amount:reserved}
        e.spend=sum([interest,fee]);e.category='fees';pay(e,cmd.funding);add(e,p.debt,principal);add(e,SPEND,e.spend);break
      }
      must(!p.loanTerms,'Record lender-confirmed amounts through the loan payment form.')
      const row=p.installments.find(x=>x.id===cmd.installment); must(row,'That installment is not part of this plan.')
      const n=await funding(cmd.funding,[...liquidKinds,'person'])
      const friends: {person:Id;amount:number}[]=[]
      for (const f of cmd.funding) { const a=await account(f.account); if (a.kind==='person') { friends.push({person:a.id,amount:f.amount}) } }
      must(n <= installmentDue(row),'The payment exceeds this installment’s remaining amount.')
      const fee=Math.min(row.fee-row.paidFee,n)
      const interest=Math.min(row.interest-row.paidInterest,n-fee)
      const principal=n-fee-interest
      must(principal <= Math.max(0,-a.balance),'Principal exceeds the current recorded debt. Check for a payment already recorded.')
      if(a.kind==='loan'){const reserved=sum((await r.list<Reserve>('reserve')).filter(x=>x.loanPlan===p.id).map(x=>x.amount));must(reserved<=principalLeft(p)-principal,'Configure the loan forecast and apply the earmarked contributions before reducing the principal below the reserved amount.')}
      row.paidFee=sum([row.paidFee,fee]); row.paidInterest=sum([row.paidInterest,interest]); row.paidPrincipal=sum([row.paidPrincipal,principal]); put(p)
      e=recorded('emi-payment',n,n-sum(friends.map(f=>f.amount)));e.linked=p.id;e.installment=row.id;e.cardPaymentTo=a.id;e.project=p.project;e.shares=friends;e.statement=cmd.statement
      for(const f of friends)await settle(f.person,f.amount,true,undefined,p.purchase,e)
      e.linked=p.id
      e.spend=fee+interest; e.category='fees'; pay(e,cmd.funding); add(e,p.debt,principal); add(e,SPEND,fee+interest)
      if(a.kind==='card')await allocateBill(a.id,cmd.statement,n,cmd.day,e);else must(!cmd.statement,'Only card EMIs can link to a card statement.')
      break
    }
    case 'emi-convert': {
      const p=await requireDoc<Plan>(cmd.plan,'plan'),t=p.cardTerms
      must(t && p.purchase && !p.emiAccount && !p.closed,'This card plan is not eligible for another conversion.')
      await account(p.debt,['card'])
      const source=await r.entry(p.purchase)
      must(source && cmd.day>=source.day && cmd.day>=t.booking,'The posted conversion cannot precede the purchase or booking.')
      const id='emi:'+p.id
      p.emiAccount=id;put(p);put({type:'account',id,name:(p.name+' · unbilled').slice(0,100),kind:'loan',balance:0,institution:'Card EMI • unbilled principal'})
      e=recorded('emi-convert',t.booked);e.linked=p.id;e.project=p.project
      add(e,p.debt,t.booked);add(e,id,-t.booked);break
    }
    case 'emi-bill':
    case 'emi-close': {
      const p=await requireDoc<Plan>(cmd.plan,'plan')
      must(p.cardTerms&&p.emiAccount&&!p.closed,'Confirm the issuer conversion before recording billed principal.')
      const actual=clone(cmd.actual),unbilled=await account(p.emiAccount,['loan'])
      await account(p.debt,['card'])
      must(validDay(actual.day)===cmd.day && cmd.day>=p.cardTerms.booking,'Choose the actual issuer posting date.')
      for(const n of [actual.principal,actual.interest,actual.interestGst,actual.fee,actual.feeGst])money(n,true)
      integer(actual.adjustment,100);money(billTotal(actual),true)
      const remaining=Math.max(0,-unbilled.balance)
      must(actual.principal<=remaining,'Billed principal exceeds the remaining unbilled principal.')
      if(actual.remaining!==undefined)must(money(actual.remaining,true)===remaining-actual.principal,'The reported remaining principal does not match this posting.')
      if(actual.statement){
        const s=await requireDoc<Statement>(actual.statement,'statement')
        must(s.card===p.debt && cmd.day>=s.start && cmd.day<=s.close,'Choose the issuer statement covering the actual closing date.')
      }
      if(cmd.type==='emi-close'){
        must(actual.principal===remaining,'An issuer closure must account for all remaining principal.')
        p.closed=cmd.day;p.closeBill=actual
      }else{
        const row=p.installments.find(i=>i.id===cmd.installment)
        must(row && !row.actual,'That installment is already posted or does not exist.')
        row.actual=actual;reconcileForecast(p,cmd.day,cmd.id)
      }
      const cost=financeCost(actual)
      must(billTotal(actual)>0,'Enter an actual non-zero billing or closure.')
      put(p);e=recorded(cmd.type,billTotal(actual));e.linked=p.id;e.installment=cmd.type==='emi-bill'?cmd.installment:undefined;e.project=p.project;e.statement=actual.statement;e.spend=cost;e.category='fees'
      add(e,p.emiAccount,actual.principal);add(e,p.debt,-billTotal(actual));add(e,SPEND,cost);break
    }
    case 'emi-offset': {
      const p=await requireDoc<Plan>(cmd.plan,'plan')
      must(p.cardTerms?.offer==='cashback'&&p.purchase,'Only a separately posted cashback offer can record this adjustment.')
      await account(cmd.account,[...liquidKinds,'card'])
      const n=money(cmd.amount),delta=cmd.clawback?-n:n
      const net=sum([p.offsetNet??0,delta])
      must(net>=0,'A clawback cannot exceed the cashback actually received.')
      const q=await requireDoc<Claim>(p.purchase,'claim')
      q.cashback=sum([q.cashback,delta]);must(q.cashback>=0&&q.cashback<=q.total,'This linked cashback exceeds the purchase or posted credit.')
      p.offsetNet=net;p.offsetPosted=cmd.day;put(p);put(q)
      e=recorded('emi-offset',n);e.linked=p.id;e.cashback=delta
      add(e,cmd.account,delta);add(e,CASHBACK,-delta);break
    }
    case 'amend': {
      must(!cmd.receipt,'Attachments cannot be changed from this form.')
      const existing=await r.entry(key(cmd.entry)); must(existing,'That entry could not be found.')
      const c=await catalog()
      const {label:oldLabel, note, merchant, tags, time}=existing
      put({type:'amendment',id:cmd.id,entry:existing.id,day:cmd.day,previous:{label:oldLabel,note,merchant,tags,time}})
      const updated={...existing,...(cmd.time!==undefined?{time:cmd.time}:{}),label:cmd.label.trim(),note:cmd.note?.trim(),merchant:cmd.merchant?.trim(),tags:[...new Set(cmd.tags ?? [])]}
      if(updated.merchant && !c.merchants.includes(updated.merchant)) { c.merchants=[...c.merchants,updated.merchant].slice(-1000);put(c) }
      if(updated.tags.some(t=>!c.tags.includes(t))) {c.tags=[...new Set([...c.tags,...updated.tags])].slice(-150);put(c)}
      return {docs:[...docs.values()],entry:updated}
    }
    case 'reversal': {
      const original=await r.entry(key(cmd.entry))
      must(original&&['purchase','transfer','income','adjustment','valuation'].includes(original.kind),'Record a linked issuer or repayment correction instead of reversing this dependent posting.')
      const marker='reversed:'+cmd.entry;must(!(await reading<Reversed>(marker)),'This entry has already been reversed.')
      must(cmd.day>=original.day,'The reversal cannot precede the original.')
      if(original.kind==='purchase'){
        const q=await requireDoc<Claim>(original.id,'claim')
        must(!original.linked&&!q.reversed&&!q.refunded&&!q.cashback&&!q.plans.length&&q.shares.every(s=>!s.settled),'Resolve the linked schedule, refund, cashback, EMI or reimbursement first; its audited movements cannot be silently rewritten.')
        const expectation=await reading<import('./model').CashbackExpectation>('cashback-expectation:'+q.id);must(expectation?.rateBps===undefined&&expectation?.amount===undefined,'Clear the purchase’s cashback expectation before reversing its posting.')
        q.reversed=true;put(q);for(const s of q.shares)await refreshShare(q,s)
      }
      for(const leg of original.legs){
        if(leg.account.startsWith('@'))continue
        const a=await account(leg.account)
        if(a.kind==='card')must(!(await related<Statement>('statement','card',a.id)).some(s=>s.close>=original.day),'This movement belongs to an issuer statement. Record the actual linked credit or reconcile a separate adjustment instead.')
        if(a.kind==='person'&&original.kind==='adjustment'){
          const o=await requireDoc<Obligation>('adjustment:'+original.id,'obligation')
          must(o.original===o.remaining,'Settle or correct the linked person obligation first.')
          await addObligation({...o,remaining:0})
        }
      }
      e=recorded('reversal',original.amount,original.own);e.linked=original.id;e.reversalKind=original.kind
      if(original.rewardUse&&original.kind==='purchase'){await account(original.rewardUse.card,['card']);e.rewardUse=original.rewardUse;await rewardEntry(original.rewardUse,'return',e)}
      e.category=original.category;e.project=original.project;e.shares=original.shares
      for(const l of original.legs)add(e,l.account,-l.delta)
      e.income=-original.income;e.spend=-original.spend
      put({type:'reversed',id:marker,by:cmd.id});break
    }
    case 'requote': {
      const p=await requireDoc<Plan>(cmd.plan,'plan')
      must(p.cardTerms&&!p.closed,'Choose an active card EMI schedule.')
      must(cmd.installments.length>0&&cmd.installments.length<=360,'Enter updated lender rows.')
      const actual=p.installments.filter(i=>i.actual)
      let previous=actual.map(i=>i.actual!.day).sort().at(-1)??p.cardTerms.booking
      unique([...actual,...cmd.installments].map(i=>key(i.id)),'Schedule row IDs must be unique.')
      for(const i of cmd.installments){
        must(validDay(i.due)>=previous,'Updated rows must follow previous actual postings.');previous=i.due
        for(const n of [i.principal,i.interest,i.fee,i.interestGst??0,i.feeGst??0])money(n,true)
        must(!i.actual&&!i.paidPrincipal&&!i.paidFee&&!i.paidInterest,'Do not edit posted amounts from a forecast.')
      }
      const remaining=p.cardTerms.booked-sum(actual.map(i=>i.actual!.principal))
      must(sum(cmd.installments.map(i=>i.principal))===remaining,'Updated unposted principal must equal the full remaining principal.')
      put({type:'schedule-revision',id:cmd.id,plan:p.id,day:cmd.day,previous:clone(p.installments)})
      p.installments=[...actual,...clone(cmd.installments)];p.certainty=cmd.certainty;p.staleQuote=false;put(p);break
    }
    default: throw new Error('Unknown posting type.')
  }
  if (!e) { must(!cmd.receipt,'A receipt must be attached to a posting.'); return {docs:[...docs.values()]} }

  const condensed=new Map<Id, number>()
  for (const leg of e.legs) condensed.set(leg.account,sum([condensed.get(leg.account) ?? 0,leg.delta]))
  e.legs=[...condensed].filter(([,n])=>n!==0).map(([account,delta])=>({account,delta}))
  const fullyRedeemed=e.amount===0&&e.legs.length===0&&Boolean(e.rewardUse)&&(e.kind==='purchase'||e.kind==='reversal'&&e.reversalKind==='purchase')
  must((fullyRedeemed||e.legs.length>=2)&&sum(e.legs.map(l=>l.delta))===0,'The posting does not balance.')
  let cash=0
  for (const l of e.legs) if (!l.account.startsWith('@')) {
    const a=await account(l.account)
    a.balance=sum([a.balance,l.delta]);
    if(liquidKinds.includes(a.kind)&&l.delta<0){const earmarked=sum((await related<Reserve>('reserve','account',a.id)).filter(x=>x.loanPlan).map(x=>x.amount));must(!earmarked||a.balance>=earmarked,'This movement would spend earmarked loan contributions. Record the linked loan payment instead.')}
    if(a.kind==='loan'&&l.delta>0){
      const ids=new Set((await related<Plan>('plan','debt',a.id)).map(p=>p.id))
      if(ids.size){
        const all=await r.list<Reserve>('reserve')
        const current=[...new Map([...all,...[...docs.values()].filter((d):d is Reserve=>d.type==='reserve')].map(d=>[d.id,d])).values()]
        const reserved=sum(current.filter(d=>d.loanPlan&&ids.has(d.loanPlan)).map(d=>d.amount))
        must(!reserved||reserved<=Math.max(0,-a.balance),'This debt change would strand earmarked contributions. Apply them to an actual loan payment first.')
      }
    }
    if(a.kind==='person')must(sum([a.receivable??0,-(a.payable??0)])===a.balance,'The person’s open obligations no longer match the ledger.');put(a)
    if (liquidKinds.includes(a.kind)) cash=sum([cash,l.delta])
  }
  if (!['opening','valuation','adjustment','statement-rounding'].includes(e.kind)&&!(e.kind==='reversal'&&['opening','valuation','adjustment'].includes(e.reversalKind??''))) { e.cashIn=Math.max(0,cash); e.cashOut=Math.max(0,-cash) }
  const c=await catalog()
  const m=e.day.slice(0,7)
  const month=clone(await r.month(m)) ?? addRollup(m)
  applyRollup(month,e)
  if (!c.months.includes(m)) { c.months.push(m); c.months.sort(); put(c) }
  if (e.merchant && !c.merchants.includes(e.merchant)) { c.merchants=[...c.merchants,e.merchant].slice(-1000); put(c) }
  if (e.tags?.some(t=>!c.tags.includes(t))) { c.tags=[...new Set([...c.tags,...e.tags])].slice(-150); put(c) }
  return {docs:[...docs.values()],entry:e,rollup:month}
}
