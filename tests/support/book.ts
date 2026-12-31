import { validateIntegrity } from '../../src/data/integrity/integrity'
import type { RecordSource } from '../../src/data/integrity/integrity'
import { Ledger, MemoryAdapter, stores } from '../../src/data/core/repository'
import type { Store, Write } from '../../src/data/core/repository'
import type { Account, Command, Entry, Kind, Plan, Rollup, Statement } from '../../src/domain/core/model'

const hash=async(id:string)=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id))).toString('hex')
/** An in-memory book that keeps every stored record, so a test can put it through
 * the same checks that a restore applies before it replaces a vault. */
export class RecordedAdapter extends MemoryAdapter {
  readonly records=new Map<Store,Map<string,unknown>>(stores.map(s=>[s,new Map()]))
  override async compareAndWrite(revision:number,writes:Write[]){
    const saved=await super.compareAndWrite(revision,writes)
    if(saved)for(const w of writes){
      if(w.remove)this.records.get(w.store)!.delete(w.id)
      else this.records.get(w.store)!.set(w.id,w.store==='receipts'?w.value:JSON.parse(JSON.stringify(w.value)))
    }
    return saved
  }
  source():RecordSource {
    const records=this.records
    return {
      async *scan<T>(store:Store){for(const [id,value] of records.get(store)!)yield {hash:await hash(id),value:structuredClone(value) as T}},
      async entry(id){const e=records.get('entries')!.get(id);return e?structuredClone(e) as Entry:undefined},
      operationHash:hash,
    }
  }
}
let serial=0
type Loose=Omit<Command,'id'|'day'|'label'>&{id?:string;day?:string;label?:string}
export class Book {
  readonly adapter=new RecordedAdapter()
  readonly ledger=new Ledger(this.adapter)
  /** Record a command and return its id. Unset details get plain defaults. */
  run(cmd:Loose|Record<string,unknown>){const c={id:'t'+ ++serial,day:'2026-12-01',label:'Test entry',...cmd} as Command;return this.ledger.command(c)}
  account(id:string,kind:Kind,opening=0){return this.run({type:'account',day:'2026-01-01',account:{type:'account',id,name:id,kind,balance:0,...(kind==='card'?{limit:500_000_00}:{})},opening})}
  balance=async(id:string)=>(await this.ledger.document<Account>(id))!.balance
  bill=async(id='bill')=>(await this.ledger.document<Statement>(id))!
  plan=async(id:string)=>(await this.ledger.document<Plan>(id))!
  month=async(month='2026-12')=>(await this.ledger.month(month)) as Rollup
  /** Throws what a restore of this book would report. */
  async restorable(){
    const result=await validateIntegrity(this.adapter.source())
    if(result.maxRevision!==await this.adapter.revision())throw new Error('The operation history does not match the book revision.')
    return result
  }
}
export async function cardBook(){
  const b=new Book()
  await b.account('bank','bank',100_000_00);await b.account('card','card')
  return b
}
export const bill=(total:number,extra:Record<string,unknown>={})=>({type:'statement',day:'2026-12-20',statement:{id:'bill',name:'December',card:'card',start:'2026-11-11',close:'2026-12-10',due:'2026-12-28',total,minimum:0,rounding:false,...extra}})
export const spend=(amount:number,extra:Record<string,unknown>={})=>({type:'purchase',funding:[{account:'card',amount}],category:'food',shares:[],...extra})
export const pay=(amount:number,day:string,extra:Record<string,unknown>={})=>({type:'card-payment',day,card:'card',funding:[{account:'bank',amount}],...extra})
export const emi=(id:string,purchase:string,amount:number,count:number,booking='2026-11-05')=>({type:'plan',day:booking,plan:{type:'plan',id,name:'Phone EMI',debt:'card',purchase,certainty:'exact',noCost:false,subsidy:0,
  cardTerms:{offer:'regular',checkout:amount,payInFull:amount,down:0,booked:amount,aprBps:0,booking,basis:'monthly',gstBps:1800,feeExGst:0,offset:0},
  installments:Array.from({length:count},(_,i)=>({id:id+':'+i,due:new Date(Date.UTC(2026,+booking.slice(5,7)+i,5)).toISOString().slice(0,10),principal:amount/count,interest:0,fee:0,interestGst:0,feeGst:0,paidPrincipal:0,paidInterest:0,paidFee:0}))}})
export const posting=(day:string,principal:number,extra:Record<string,unknown>={})=>({day,principal,interest:0,interestGst:0,fee:0,feeGst:0,adjustment:0,...extra})
