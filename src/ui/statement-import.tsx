import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowUpFromLine, FileCheck2, FileText, LockKeyhole } from 'lucide-react'
import { dateName, fmt, newId, today } from '../domain/math'
import { assessStatementImport, issuerNames, MAX_IMPORT_BYTES, statementFieldLabels, statementImportId } from '../domain/statement-import'
import type { ImportIssueCode, ParsedStatement, StatementImport, StatementRowKind } from '../domain/statement-import'
import { readStatementFile, StatementPdfError } from '../data/statement-pdf/protocol'
import type { ReadProgress, StatementPdfCode } from '../data/statement-pdf/protocol'
import { Badge, errorText, Field, Modal, Panel } from './common'
import type { ScreenProps } from './types'

const errors:Record<StatementPdfCode,string>={
  'password':'This issuer PDF needs a password. Enter it to open the file on this device.',
  'wrong-password':'That password did not open this PDF. Try the issuer’s password again.',
  'invalid-file':'This file is not a readable PDF. Download the original statement from your issuer and try again.',
  'too-big':'This PDF exceeds the 24 MiB on-device limit.',
  'too-many-pages':'This PDF exceeds the 36-page on-device limit.',
  'too-many-rows':'This statement exceeds the 1,500-row on-device limit.',
  limit:'This PDF is too complex to process safely on this device. Try a smaller statement or enter its figures manually.',
  engine:'The local reader could not read this file. If the app is still preparing offline files, wait until it is ready and try again.',
  unsupported:'This statement layout was not recognised. Try the original issuer PDF or add the bill manually.',
  'no-rows':'No usable dated transactions were found. Check that this is a complete credit card statement.',
  cancelled:'Import canceled. Nothing was saved.',
}
const issueLabels:Record<ImportIssueCode,string>={
  'unreadable-page':'No text could be read on this page.',
  'unreadable-row':'Some transaction text or amounts could not be read.',
  'missing-date':'A transaction is missing a readable date.',
  'ambiguous-direction':'A charge or credit could not be identified safely.',
  'conflicting-summary':'The PDF shows conflicting figures for a printed total.',
  'unsupported-section':'A transaction section could not be safely interpreted.',
  'period-conflict':'The printed billing dates conflict.',
  'row-outside-period':'At least one row is dated outside the displayed cycle.',
  'summary-relationship':'The printed statement figures do not agree.',
}
const kinds:Record<StatementRowKind,string>={purchase:'Purchase',payment:'Payment',refund:'Refund',cashback:'Cashback',fees:'Fee or interest',emi:'EMI', 'other-credit':'Credit · type unconfirmed','other-charge':'Charge · type unconfirmed'}
const checksText=(p:ReadProgress)=>p.phase==='opening'?'Opening PDF on this device…':p.phase==='checking'?'Checking statement figures…':p.phase==='recognizer'?'Starting the offline text reader…':(p.phase==='scan'?'Scanning page ':'Reading page ')+p.page+' of '+p.pages+'…'
const reviewDate=(day?:string)=>day?dateName(day,true):'Not read'
const signed=(paise:number)=>paise>0?'+'+fmt(paise):fmt(paise)
const nice=(p:unknown)=>p instanceof StatementPdfError?errors[p.code]:'Could not read this PDF on this device. Nothing was saved.'
const pageSize=6

export function CardStatementImports({p,card}:{p:ScreenProps;card:string}){
  const [open,setOpen]=useState(false),[saved,setSaved]=useState<StatementImport>()
  const [items,setItems]=useState<StatementImport[]>([]),[next,setNext]=useState<string>(),[problem,setProblem]=useState('')
  const [loading,setLoading]=useState(true),[listRevision,setListRevision]=useState(0)
  const requestId=useRef(0)
  const cardName=p.data.accounts.find(a=>a.id===card)?.name??'Selected card'
  const readMore=async(after?:string)=>{
    const n=++requestId.current
    setLoading(true);setProblem('')
    try{
      const result=await p.ledger.relatedPage<StatementImport>('statement-import','card',card,pageSize,after)
      if(requestId.current!==n)return
      setItems(xs=>after?[...xs,...result.items]:result.items)
      setNext(result.next)
    }catch(e){if(requestId.current===n)setProblem(errorText(e))}
    finally{if(requestId.current===n)setLoading(false)}
  }
  useEffect(()=>{void readMore();return()=>{requestId.current++}},[p.ledger,p.rev,card,listRevision])
  return <Panel title="Statement imports" eyebrow="LOCAL PDF REVIEW" className="separate statement-imports">
    <div className="statement-import-intro">
      <div><p className="caption">Read issuer PDFs on this device, including supported scans. Saving a review does not change card balances or create transactions.</p></div>
      <button type="button" className="button secondary" onClick={()=>setOpen(true)}><ArrowUpFromLine size={17}/> Import PDF</button>
    </div>
    {p.demo&&<p className="caption">In the sample book, saved imports are temporary. Try only a synthetic or redacted PDF here.</p>}
    {problem&&<p className="notice error" role="alert">{problem}</p>}
    {items.length>0&&<ul className="statement-list import-staged-list">
      {items.map(item=><li key={item.id}>
        <div><strong>{issuerNames[item.data.issuer]}</strong><small>{item.data.period.close?'Closed '+reviewDate(item.data.period.close):item.data.period.statementDate?'Statement dated '+reviewDate(item.data.period.statementDate):'Cycle not read'} · {item.data.rows.length} rows · Saved {reviewDate(item.stagedOn)}</small></div>
        <Badge tone="amber">Staged only</Badge>
        <button type="button" className="button small secondary" onClick={()=>setSaved(item)}>Review import</button>
      </li>)}
    </ul>}
    {next&&<button className="text-button" type="button" disabled={loading} onClick={()=>void readMore(next)}>{loading?'Reading…':'Load more imports'}</button>}
    {open&&<ImportDialog p={p} card={card} cardName={cardName} close={()=>setOpen(false)} stored={item=>{setSaved(item);setOpen(false);setListRevision(n=>n+1)}}/>}
    {saved&&<Modal title="Saved statement import" close={()=>setSaved(undefined)} className="statement-import-dialog">
      <div className="entry-form"><p className="notice">Saved for {cardName}. These figures are source evidence, not posted ledger transactions.</p>
        <StatementEvidence data={saved.data}/>
        {saved.reviewed.issuerRounding!==undefined&&<p className="caption">Confirmed printed rounding: {signed(saved.reviewed.issuerRounding)}. No adjustment posted.</p>}
        <div className="form-actions"><button type="button" className="button secondary" onClick={()=>setSaved(undefined)}>Done</button></div>
      </div>
    </Modal>}
  </Panel>
}

function ImportDialog({p,card,cardName,close,stored}:{p:ScreenProps;card:string;cardName:string;close:()=>void;stored:(item:StatementImport)=>void}){
  const [file,setFile]=useState<File>(),[scan,setScan]=useState(false),[problem,setProblem]=useState('')
  const [password,setPassword]=useState(false),[progress,setProgress]=useState<ReadProgress>(),[saving,setSaving]=useState(false)
  const [preview,setPreview]=useState<{data:ParsedStatement;sourceHash:string}>()
  const [reviewed,setReviewed]=useState(false),[rounding,setRounding]=useState(false)
  const live=useRef<AbortController|undefined>(undefined),saveRequest=useRef(false)
  const passwordInput=useRef<HTMLInputElement>(null)
  const effective=preview&&assessStatementImport(preview.data)
  useEffect(()=>()=>{live.current?.abort()},[])
  useEffect(()=>{if(password)passwordInput.current?.focus()},[password])
  function reset(){
    live.current?.abort();live.current=undefined
    setPreview(undefined);setProgress(undefined);setProblem('');setPassword(false);setReviewed(false);setRounding(false)
    if(passwordInput.current)passwordInput.current.value=''
  }
  function cancelRead(){reset();setProblem(errors.cancelled)}
  function dismiss(){if(saveRequest.current)return;live.current?.abort();close()}
  async function read(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!file||live.current||saveRequest.current)return
    const f=new FormData(e.currentTarget),phrase=String(f.get('pdf-password')??'')
    if(passwordInput.current)passwordInput.current.value=''
    const controller=new AbortController();live.current=controller
    const {signal}=controller
    setProblem('');setPassword(false);setProgress({phase:'opening'});setReviewState()
    try{
      const {bytes,sourceHash}=await readStatementFile(file,signal)
      const existing=await p.ledger.document<StatementImport>(statementImportId(sourceHash))
      if(signal.aborted||live.current!==controller)return
      if(existing){
        if(existing.card===card){stored(existing);p.saved('This PDF is already saved. Opened its existing review.')}
        else setProblem('This exact PDF is already saved under a different card. It cannot be saved twice.')
        return
      }
      const {decodeStatementPdf}=await import('../data/statement-pdf/pdf')
      if(signal.aborted||live.current!==controller)return
      const data=await decodeStatementPdf(bytes,phrase,{signal,forceScan:scan,progress:v=>{if(live.current===controller)setProgress(v)}})
      if(live.current===controller&&!signal.aborted){setPreview({data,sourceHash});setFile(undefined)}
    }catch(err){
      if(live.current!==controller||signal.aborted)return
      setProblem(nice(err));setPassword(err instanceof StatementPdfError&&(err.code==='password'||err.code==='wrong-password'))
    }finally{
      if(live.current===controller){live.current=undefined;setProgress(undefined)}
    }
  }
  function setReviewState(){setReviewed(false);setRounding(false)}
  async function save(){
    if(!preview||!reviewed||saveRequest.current)return
    const day=today(),item:StatementImport={type:'statement-import',id:statementImportId(preview.sourceHash),card,sourceHash:preview.sourceHash,stagedOn:day,
      data:preview.data,reviewed:rounding&&effective?.roundingCandidate!==undefined?{issuerRounding:effective.roundingCandidate}:{}}
    saveRequest.current=true;setSaving(true);setProblem('')
    try{
      await p.ledger.command({type:'statement-import',id:newId(),day,label:'Staged credit card PDF',staged:item})
      stored(item);p.saved('Statement saved for review. No transactions posted.')
    }catch(err){setProblem(errorText(err))}
    finally{setSaving(false);saveRequest.current=false}
  }
  return <Modal title={preview?'Review statement PDF':'Import credit card PDF'} close={dismiss} className="statement-import-dialog">
    <div className="entry-form">
      <p className="notice"><LockKeyhole size={14}/> <span><strong>{cardName}</strong> · Read and save locally. The PDF and its password are not saved.</span></p>
      {!preview?<form className="form-grid" onSubmit={read} noValidate>
        <Field label="Credit card statement PDF" wide>
          <input type="file" accept="application/pdf,.pdf" disabled={Boolean(progress)} onChange={e=>{reset();setFile(e.currentTarget.files?.[0])}}/>
        </Field>
        <p className="caption wide">HDFC, Scapia / Federal Bank, Slice and supported INR layouts. Up to {MAX_IMPORT_BYTES/(1024*1024)} MiB and 36 pages.</p>
        {password&&<Field label="PDF password" wide><input ref={passwordInput} type="password" name="pdf-password" autoComplete="off" maxLength={1024} required placeholder="Enter the issuer PDF password"/></Field>}
        <label className="check wide"><input type="checkbox" checked={scan} disabled={Boolean(progress)} onChange={e=>setScan(e.target.checked)}/> Read pages as scans instead of using embedded text</label>
        {problem&&<p className="notice error wide" role="alert">{problem}</p>}
        {progress&&<p className="notice wide" role="status">{checksText(progress)}</p>}
        <div className="form-actions wide">{progress?<button type="button" className="button secondary" onClick={cancelRead}>Cancel reading</button>:
          <><button type="button" className="button secondary" onClick={dismiss}>Close</button><button type="submit" className="button primary" disabled={!file}><FileText size={16}/>{password?'Open with password':'Read PDF'}</button></>}</div>
      </form>:<>
        <StatementEvidence data={preview.data}/>
        {effective?.roundingCandidate!==undefined&&<label className="check"><input type="checkbox" checked={rounding} onChange={e=>setRounding(e.target.checked)} disabled={saving}/> The issuer explicitly rounded the printed bill by {signed(effective.roundingCandidate)}. Keep the difference in the review.</label>}
        <label className="check"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)} disabled={saving}/> I checked this is the right card and statement. Save its extracted figures for review only.</label>
        {problem&&<p className="notice error" role="alert">{problem}</p>}
        <div className="form-actions"><button type="button" className="button secondary" onClick={reset} disabled={saving}>Choose another PDF</button>
          <button type="button" className="button primary" onClick={()=>void save()} disabled={!reviewed||saving}><FileCheck2 size={16}/>{saving?'Saving review…':'Save for review'}</button></div>
      </>}
    </div>
  </Modal>
}
export function StatementEvidence({data}:{data:ParsedStatement}){
  const [limit,setLimit]=useState(30)
  const a=assessStatementImport(data),p=data.printed,m=data.period,scans=data.pages.filter(s=>s==='ocr').length
  const dates=(['start','close','due'] as const).map((k,i)=>({name:['Cycle starts','Statement closes','Payment due'][i],display:reviewDate(m[k]),derived:m.yearDerived?.includes(k)}))
  return <div className="import-evidence">
    <header className="import-evidence-heading">
      <div><p className="eyebrow">SOURCE STATEMENT</p><h3>{issuerNames[data.issuer]}</h3><p className="caption">{data.pages.length} {data.pages.length===1?'page':'pages'} · {data.rows.length} rows{scans?' · '+scans+' read as scans':''}</p></div>
      <Badge tone={a.status==='figures-match'?'green':'amber'}>{a.status==='figures-match'?'Figures checked':a.status==='needs-review'?'Review differences':'Totals unverified'}</Badge>
    </header>
    <dl className="import-summary">
      <div><dt>Printed total due</dt><dd>{p.totalDue===undefined?'Not read':fmt(p.totalDue)}</dd></div>
      <div><dt>Printed minimum due</dt><dd>{p.minimumDue===undefined?'Not read':fmt(p.minimumDue)}</dd></div>
      <div><dt>Previous balance</dt><dd>{p.previousBalance===undefined?'Not read':fmt(p.previousBalance)}</dd></div>
      {m.statementDate&&<div><dt>Statement date</dt><dd>{reviewDate(m.statementDate)}</dd></div>}
      {dates.map(d=><div key={d.name}><dt>{d.name}</dt><dd>{d.display}{d.derived&&<small> (year derived)</small>}</dd></div>)}
    </dl>
    <p className="caption">Check individual rows against the PDF, even when figures match. This preview is not the amount remaining to pay.</p>
    {(a.completeness==='review-needed'||!a.periodValid||data.issues.length>0)&&<div className="notice">
      <strong>Source review needed.</strong> {!a.periodValid&&'At least one billing date is missing or conflicts. '}{a.completeness==='review-needed'&&'The available rows may not be complete. '}
      {data.issues.length>0&&<ul>{data.issues.slice(0,12).map(w=><li key={w.page+':'+w.code}>Page {w.page}: {issueLabels[w.code]}</li>)}{data.issues.length>12&&<li>{data.issues.length-12} more page warnings.</li>}</ul>}
    </div>}
    <div className="import-table-scroll" tabIndex={0} role="region" aria-label="Statement amount checks">
      <table className="import-table"><caption>Printed and extracted amounts</caption>
        <thead><tr><th scope="col">Check</th><th scope="col">Printed</th><th scope="col">Calculated</th><th scope="col">Difference</th></tr></thead>
        <tbody>{a.checks.map(c=><tr key={c.field}><th scope="row">{statementFieldLabels[c.field]}</th><td>{c.printed===undefined?'Not read':fmt(c.printed)}</td><td>{fmt(c.extracted)}</td><td className={c.difference?'import-diff':''}>{c.difference===undefined?'Not checked':signed(c.difference)}</td></tr>)}
          {!a.checks.length&&<tr><td colSpan={4}>No independently printed movement totals were detected.</td></tr>}
        </tbody>
      </table>
    </div>
    <dl className="import-summary import-row-totals">
      <div><dt>Extracted charges</dt><dd>{fmt(a.charges)}</dd></div><div><dt>Extracted credits</dt><dd>{fmt(a.credits)}</dd></div><div><dt>Net movements</dt><dd>{fmt(a.net)}</dd></div>
    </dl>
    <div className="import-table-scroll" tabIndex={0} role="region" aria-label="Extracted statement rows">
      <table className="import-table"><caption>Extracted transactions ({Math.min(limit,data.rows.length)} of {data.rows.length})</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col">Amount</th></tr></thead>
        <tbody>{data.rows.slice(0,limit).map(row=><tr key={row.id}>
          <td>{reviewDate(row.day)}{row.time&&<small>{row.time}</small>}{row.postedDay&&<small>Posted {reviewDate(row.postedDay)}</small>}</td>
          <th scope="row">{row.description}<small>{kinds[row.kind]} · Page {row.page}{data.pages[row.page-1]==='ocr'?' · scan':''}</small></th>
          <td>{row.direction==='credit'?'Credit ':'Charge '}{fmt(row.amount)}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {limit<data.rows.length&&<button type="button" className="button secondary small" onClick={()=>setLimit(x=>x+30)}>Show next rows</button>}
  </div>
}
