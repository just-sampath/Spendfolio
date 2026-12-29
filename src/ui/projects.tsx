import { useEffect, useState } from 'react'
import { MapPin } from 'lucide-react'
import { projectSlice } from '../data/queries'
import { work } from '../data/work'
import type { Rollup } from '../domain/model'
import { dateName, principalLeft, sum } from '../domain/math'
import { Add, Empty, errorText, Money, Panel, Section } from './common'
import type { ScreenProps } from './types'
import { QueryRows } from './entry-list'

export function Projects(p:ScreenProps) {
  const projects=p.data.projects
  const [id,setId]=useState(''),[rolls,setRolls]=useState<Rollup[]>([]),[failure,setFailure]=useState('')
  const project=projects.find(x=>x.id===id)??projects[0]
  useEffect(()=>{
    if(!project)return
    setRolls([]);setFailure('')
    let alive=true;const job=work(p.ledger,'rollups',{}) // Every month: advances and late refunds fall outside the trip's own dates.
    job.promise.then(r=>{if(alive)setRolls(r)}).catch(e=>{if(alive)setFailure(errorText(e))})
    return()=>{alive=false;job.cancel()}
  },[project?.id,p.ledger,p.rev])
  const totals=project?projectSlice(rolls,project.id):null
  return <>
    <Section eyebrow="MONEY WITH A PURPOSE" title="Trips & projects." description="See the complete cost of something, not just the individual transactions." action={<Add label="New trip or project" click={()=>p.open({kind:'project'})}/>}/>
    {!project||!totals?<Panel><Empty title="No projects yet" description="Give a trip or purchase goal a place of its own, then link relevant entries and EMIs."/></Panel>:<>
      <div className="segmented" aria-label="Select project">{projects.map(x=><button key={x.id} aria-pressed={x.id===project.id} onClick={()=>setId(x.id)}>{x.name}</button>)}</div>
      <div className="project-banner" style={{'--project':project.color} as React.CSSProperties}><div><span className="eyebrow"><MapPin size={15}/> {project.kind==='trip'?'TRIP':'PROJECT'} · {dateName(project.start)}{project.end?' – '+dateName(project.end):''}</span><h2>{project.name}</h2>
        <p>{project.notes??(project.people.length?project.people.length+' people linked':'Personal project')}</p><div className="avatar-stack">{project.people.map(id=><span className="avatar" key={id} title={p.data.accounts.find(a=>a.id===id)?.name}>{p.data.accounts.find(a=>a.id===id)?.name.slice(0,1)}</span>)}</div></div>
        <div className="project-banner-amount"><span>Total net cost</span><Money value={totals.gross-totals.refunded}/></div>
      </div>
      {failure&&<p className="notice error" role="alert">{failure}</p>}
      <div className="summary-rail"><div><span>Your cost</span><strong><Money value={totals.own}/></strong><small>After your refunds</small></div>
        <div><span>Friends’ share</span><strong><Money value={totals.expected}/></strong><small>After allocated refunds</small></div>
        <div><span>Reimbursed</span><strong><Money value={totals.recovered}/></strong><small>Linked settlements</small></div>
        <div><span>Linked EMI principal left</span><strong><Money value={sum(p.data.plans.filter(x=>x.project===project.id).map(principalLeft))}/></strong><small>Already part of card or loan debt</small></div></div>
      <div className="toolbar"><Add label="Add project expense" click={()=>p.open({kind:'entry',project:project.id})}/><button className="button secondary" onClick={()=>p.open({kind:'project',id:project.id})}>Edit project</button>
        {p.data.plans.some(x=>x.project===project.id)&&<button className="button secondary" onClick={()=>p.navigate('plans')}>View repayment plans</button>}</div>
      <Panel title="Project activity" eyebrow="LINKED POSTINGS"><QueryRows p={p} filters={{project:project.id}}/></Panel>
    </>}
  </>
}
