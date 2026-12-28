import { useId, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, Clock3, Layers3, Palette } from 'lucide-react'
import { localTime } from '../domain/math'
import { categoryIconChoices, CategoryIcon } from './common'

const colors=[
  ['Honey','#ffc94a'],['Sage','#79af97'],['Glacier','#a9d3ff'],['Lilac','#dbc9e8'],
  ['Terracotta','#e6a293'],['Slate','#91a9bc'],
] as const

/** A short in-app palette for common choices, with the browser color input left
 * available for anyone who wants an exact color. Only that input is submitted. */
export function TintPicker({label,name,initial,compact=false}:{label:string;name:string;initial:string;compact?:boolean}){
  const [tint,setTint]=useState(initial.toLowerCase())
  const display=colors.find(([,value])=>value===tint)?.[0]??tint.toUpperCase()
  return <details className={'editor-disclosure tint-picker '+(compact?'compact':'')}>
    <summary aria-label={label}>
      <span className="tint-preview" style={{background:tint}} aria-hidden="true"/>
      <span>{compact?'Color':label}<small>{display}</small></span><ChevronDown size={15} aria-hidden="true"/>
    </summary>
    <div className="editor-options">
      <div className="swatches" role="group" aria-label={label+' presets'}>
        {colors.map(([description,value])=><button key={value} type="button" className="swatch" aria-label={description} title={description} aria-pressed={tint===value} onClick={()=>setTint(value)}><span style={{background:value}} aria-hidden="true"/></button>)}
      </div>
      <label className="custom-tint"><Palette size={16} aria-hidden="true"/> Custom color<input name={name} type="color" value={tint} onChange={e=>setTint(e.target.value)}/></label>
    </div>
  </details>
}

export function IconPicker({name,initial,label}:{name:string;initial:string;label:string}){
  const [icon,setIcon]=useState(initial)
  const current=categoryIconChoices.find(v=>v.id===icon)?.label??'General'
  return <details className="editor-disclosure icon-picker">
    <summary aria-label={label}><span className="entry-icon"><CategoryIcon name={icon}/></span><span>Icon<small>{current}</small></span><ChevronDown size={15} aria-hidden="true"/></summary>
    <input type="hidden" name={name} value={icon}/>
    <div className="editor-options category-icons" role="group" aria-label={label+' choices'}>
      {categoryIconChoices.map(({id,label})=><button type="button" key={id} aria-pressed={icon===id} onClick={()=>setIcon(id)}><CategoryIcon name={id}/>{label}</button>)}
    </div>
  </details>
}

export function EntryTypeMenu({types,selected,pick}:{types:Record<string,string>;selected:string;pick:(id:string)=>void}){
  const menu=useRef<HTMLDetailsElement>(null)
  const summary=useRef<HTMLElement>(null)
  const groups=[
    ['Cards & credits',['card-payment','refund','cashback']],
    ['Shared money',['lend','borrow','settle-in','settle-out']],
    ['Balances & assets',['adjustment','loan-draw','valuation']],
  ] as const
  const dismiss=()=>{if(menu.current)menu.current.open=false;summary.current?.focus()}
  const other=groups.some(([,ids])=>ids.some(id=>id===selected))
  return <details className="editor-disclosure entry-type-menu" ref={menu} onKeyDown={e=>{if(e.key==='Escape'&&menu.current?.open){e.preventDefault();e.stopPropagation();dismiss()}}}>
    <summary ref={summary}><Layers3 size={17} aria-hidden="true"/><span>More entry types{other&&<small>{types[selected]}</small>}</span><ChevronDown size={15} aria-hidden="true"/></summary>
    <div className="editor-options entry-type-options">
      {groups.map(([label,ids])=><fieldset key={label}><legend>{label}</legend>{ids.map(id=><button key={id} type="button" aria-pressed={selected===id} onClick={()=>{pick(id);dismiss()}}>{types[id]}</button>)}</fieldset>)}
    </div>
  </details>
}

/** In-app shortcuts for common values, with a native field for exact editing,
 * calendar navigation, validation and the user's usual keyboard and input. */
export function EntryWhen({label,name,type,initial,required,hint,max,bookDay,onValue}:{label:string;name:string;type:'date'|'time';initial:string;required:boolean;hint?:string;max?:string;bookDay?:string;onValue?:(s:string)=>void}){
  const id=useId(),ref=useRef<HTMLInputElement>(null)
  const Icon=type==='date'?CalendarDays:Clock3
  function choose(value:string){
    const el=ref.current
    if(!el)return
    el.value=value
    el.dispatchEvent(new Event('input',{bubbles:true}))
  }
  return <div className="field temporal-field">
    <div className="temporal-heading"><label htmlFor={id}><Icon size={16} aria-hidden="true"/>{label}</label>
      {type==='time'?<button type="button" className="temporal-shortcut" onClick={()=>choose(localTime())}>Now</button>:
        bookDay&&<button type="button" className="temporal-shortcut" onClick={()=>choose(bookDay)}>Today</button>}</div>
    <input ref={ref} id={id} name={name} type={type} defaultValue={initial} max={max} required={required} aria-describedby={hint?id+'-hint':undefined} onInput={e=>onValue?.(e.currentTarget.value)}/>
    {hint&&<small id={id+'-hint'}>{hint}</small>}
  </div>
}
