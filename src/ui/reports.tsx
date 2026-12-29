import { useEffect, useMemo, useState } from 'react'
import { ArrowDownLeft, ArrowDownToLine, ArrowUpRight, Globe2 } from 'lucide-react'
import { balances } from '../data/queries'
import type { Filters } from '../data/queries'
import { allMeasures } from '../data/report-scope'
import type { ReportMeasure, ReportRollup } from '../data/report-scope'
import { work } from '../data/work'
import { dateName, dayInRange, FIRST_DAY, LAST_DAY, monthEnd, monthName, sum, trailingSixMonths } from '../domain/math'
import { CategoryIcon, Empty, errorText, Field, LedgerSum, Money, Panel, Section } from './common'
import { iconStyle } from './tint'
import type { ScreenProps } from './types'
import { Bars } from './overview'

const reportDateLabel=(date:string,emptyLabel:string)=>date?(dayInRange(date)?dateName(date,true):'Date incomplete'):emptyLabel

export function Reports(p:ScreenProps) {
  const [view,setView]=useState<'spending'|'cash'|'report'>('report')
  const [range,setRange]=useState(()=>({from:trailingSixMonths(p.month)[0]+'-01',through:monthEnd(p.month)}))
  const throughValid=dayInRange(range.through)
  const incompleteDate=Boolean(range.from&&!dayInRange(range.from)||range.through&&!throughValid)
  const chartMonth=throughValid?range.through.slice(0,7):p.month
  const [accountIds,setAccountIds]=useState<string[]>([]),[measures,setMeasures]=useState<ReportMeasure[]>(allMeasures),[merchant,setMerchant]=useState('')
  const filters=useMemo<Filters>(()=>({...range,accounts:accountIds,report:true,measures,merchant:merchant||undefined}),[range,accountIds,measures,merchant])
  const [result,setResult]=useState<{key:string;rows:ReportRollup[]}>(),[reportError,setError]=useState(''),[pending,setPending]=useState(true)
  const reportKey=JSON.stringify(filters)+':'+p.rev
  const rolls=!incompleteDate&&result?.key===reportKey?result.rows:[]
  const loading=!incompleteDate&&(pending||result?.key!==reportKey&&!reportError)
  useEffect(()=>{
    if(incompleteDate)return
    setPending(true);setError('');setResult(undefined);let alive=true
    const job=work(p.ledger,'rollups',filters)
    job.promise.then(r=>{if(alive){setResult({key:reportKey,rows:r});setPending(false)}}).catch(e=>{if(alive){setError(errorText(e));setPending(false)}})
    return()=>{alive=false;job.cancel()}
  },[filters,incompleteDate,p.ledger,reportKey])
  const totals=p.data.catalog.categories.map(c=>({...c,amount:sum(rolls.map(r=>r.categories[c.id]??0))})).filter(c=>c.amount!==0).sort((a,b)=>b.amount-a.amount)
  const maximum=Math.max(1,...totals.map(c=>Math.abs(c.amount)))
  const b=balances(p.data.accounts)
  const exportTotals=()=>{
    const csv=['Month,Income INR,Personal spending INR,Reimbursements INR,Earmarked loan contributions (not income) INR,Net income less personal spending INR,Cashback INR,Refunds INR,Cash in INR,Cash out INR,Net liquid cash flow INR,Checkout reward savings INR,Issuer reward credit INR',...rolls.map(r=>[r.month,...[r.income,r.spend,r.reimbursements??0,r.loanContributions??0,r.net??r.income-r.spend,r.cashback,r.refund,r.cashIn,r.cashOut,r.cashIn-r.cashOut,r.rewardSavings??0,r.rewardCredits??0].map(n=>(n/100).toFixed(2))].join(','))].join('\n')
    const file=new Blob([csv],{type:'text/csv'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.download='spendfolio-report.csv';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <>
    <Section eyebrow="THE BIG PICTURE" title="Insights" description="Look back over your cash flow, category spending and account composition." action={<button className="button secondary" disabled={incompleteDate||loading||!rolls.length||Boolean(reportError)} onClick={exportTotals}><ArrowDownToLine size={17}/> Export totals CSV</button>}/>
    <div className="segmented insights-tabs" aria-label="Insight view">{(['spending','cash','report'] as const).map((v,i)=><button type="button" key={v} aria-pressed={view===v} onClick={()=>setView(v)}>{['Spending','Cash flow','Report builder'][i]}</button>)}</div>
    {view!=='report'&&<p className="caption insights-scope">{reportDateLabel(range.from,'Start')} – {reportDateLabel(range.through,'End')} · {accountIds.length?accountIds.length+' selected accounts':'All accounts'}{merchant?' · '+merchant:''}. Change the scope in Report builder.</p>}
    {view==='report'&&<>    <div className="toolbar report-controls"><Field label="From"><input type="date" min={FIRST_DAY} max={LAST_DAY} value={range.from} onChange={event=>setRange({...range,from:event.target.value})}/></Field><Field label="Through"><input type="date" min={FIRST_DAY} max={LAST_DAY} value={range.through} onChange={event=>setRange({...range,through:event.target.value})}/></Field>
      <Field label="Merchant"><select value={merchant} onChange={e=>setMerchant(e.target.value)}><option value="">All merchants</option>{[...p.data.catalog.merchants].sort((a,b)=>a.localeCompare(b)).map(name=><option key={name} value={name}>{name}</option>)}</select></Field>
      <span className="muted" role="status">{!incompleteDate&&(loading?'Preparing report on this device…':rolls.length+(rolls.length===1?' month covered':' months covered'))}</span></div>
    <Panel className="separate" title="Report scope">
      <fieldset className="reward-fieldset"><legend>Accounts (none selected = all)</legend><div className="toolbar inline">{p.data.accounts.filter(a=>a.kind!=='person').map(a=><label className="check" key={a.id}><input type="checkbox" checked={accountIds.includes(a.id)} onChange={e=>setAccountIds(old=>e.target.checked?[...old,a.id].sort():old.filter(id=>id!==a.id))}/>{a.name}{a.archived?' (archived)':''}</label>)}</div>{accountIds.length>0&&<button className="text-button" onClick={()=>setAccountIds([])}>All accounts</button>}</fieldset>
      <fieldset className="reward-fieldset"><legend>Include</legend><div className="toolbar inline">{(['income','spend','reimbursements'] as const).map((m,i)=><label className="check" key={m}><input type="checkbox" checked={measures.includes(m)} onChange={e=>setMeasures(old=>e.target.checked?allMeasures.filter(x=>x===m||old.includes(x)):old.filter(x=>x!==m))}/>{['Income','Personal spending','Reimbursements'][i]}</label>)}</div></fieldset>
      <p className="caption">Mixed funding allocates personal spending by actual funded proportions, to the paise. Refunds follow the account receiving the actual credit. Transfers and card repayments are not spending.</p>
    </Panel>
    <p className="caption">CSV exports are not encrypted. Keep them private; they cannot restore your book.</p>
    </>}
    {incompleteDate?<p className="notice error" role="status">Choose a valid date.</p>:reportError&&<p className="notice error" role="alert">{reportError}</p>}
    {view!=='cash'&&!incompleteDate&&<>
    <div className="number-band"><div><small>Income in period</small><Money value={sum(rolls.map(r=>r.income))}/></div><div><small>Personal spending</small><Money value={sum(rolls.map(r=>r.spend))}/></div><div><small>Cashback</small><Money value={sum(rolls.map(r=>r.cashback))}/></div><div><small>Refunds</small><Money value={sum(rolls.map(r=>r.refund))}/></div></div>
    <div className="number-band"><div><small>Purchase reimbursements</small><Money value={sum(rolls.map(r=>r.reimbursements??0))}/></div><div><small>Net income less personal spending</small><Money value={sum(rolls.map(r=>r.net??0))}/></div><div><small>Loan contributions (not income)</small><Money value={sum(rolls.map(r=>r.loanContributions??0))}/></div><div><small>Net liquid cash flow</small><Money value={sum(rolls.map(r=>r.cashIn-r.cashOut))}/></div></div>
    <p className="caption">Reimbursements are collections of purchase shares, not income or a second reduction of personal spending. Net income less personal spending includes only the checked income and spending measures; the cash flow shows actual liquid account movements of matching entries, excluding opening balances and adjustments. Earmarked external loan contributions are reported separately and never as salary or ordinary income.</p>
    </>}
    <div className="insights-results">
    {view!=='cash'&&!incompleteDate&&<Panel title="Realised reward benefits" className="separate"><div className="number-band halved"><div><small>Checkout reward savings</small><Money value={sum(rolls.map(r=>r.rewardSavings??0))}/></div><div><small>Issuer reward statement credits</small><Money value={sum(rolls.map(r=>r.rewardCredits??0))}/></div></div><p className="caption">Checkout savings are already reflected in net actual spending and are not new income or cash movements. Issuer reward credits are actual posted card benefits, not direct cashback.</p></Panel>}
    {view!=='spending'&&<Panel title="Cash flow" eyebrow="LAST SIX MONTHS IN RANGE" className="chart-panel"><Bars rolls={incompleteDate?undefined:rolls} month={chartMonth} large/><p className="caption"><ArrowDownLeft size={15}/> Green: cash in <ArrowUpRight size={15}/> Slate: cash out</p>{view==='cash'&&!incompleteDate&&<LedgerSum label="Net liquid cash flow" lines={[{label:'Cash in',value:sum(rolls.map(r=>r.cashIn))},{label:'Cash out',value:sum(rolls.map(r=>r.cashOut)),operator:'−'},{label:'Net liquid cash flow',value:sum(rolls.map(r=>r.cashIn-r.cashOut)),operator:'='}]}/>}</Panel>}
      {view!=='cash'&&!incompleteDate&&<Panel title="Where you spent" eyebrow="PERSONAL SHARE, NET OF REFUNDS">
        {totals.length?<ul className="budget-list report-cats">{totals.map(c=><li key={c.id}><button onClick={()=>p.navigate('activity',{...range,accounts:accountIds,merchant:merchant||undefined,category:c.id})} aria-label={'View journal for '+c.name}><span className="entry-icon" style={iconStyle(c.tint)}><CategoryIcon name={c.icon}/></span><strong>{c.name}</strong><Money value={c.amount}/></button><div className="progress"><span style={{width:Math.abs(c.amount)/maximum*100+'%',background:c.tint}}/></div></li>)}</ul>:<Empty title="No category spending here" description="Try a range with expense entries."/>}
      </Panel>}
    </div>
    {view==='report'&&!incompleteDate&&<><Panel className="separate" title="Report by month"><ul className="simple-list">{rolls.map(r=><li key={r.month}><strong>{monthName(r.month)}</strong><Money value={r.spend}/><button className="text-button" onClick={()=>p.navigate('activity',{accounts:accountIds,merchant:merchant||undefined,from:r.month+'-01'>range.from?r.month+'-01':range.from,through:monthEnd(r.month)<range.through?monthEnd(r.month):range.through})}>Journal (all entry types)</button></li>)}</ul></Panel>
    <Panel className="separate" title="Balance breakdown" eyebrow="CURRENT, NOT PERIOD-END" action={<Globe2 className="subtle-icon" size={22}/>}>
      <ul className="simple-list">{[['Liquid accounts',b.cash],['Holdings',b.holdings],['Credit card balances',b.cards],['Loan balances',b.loans],['People owe you',b.receivable],['You owe people',-b.payable],['Net worth',b.net]].map(([name,v])=><li key={name}><strong>{name}</strong><Money value={Number(v)}/></li>)}</ul>
    </Panel></>}
  </>
}
