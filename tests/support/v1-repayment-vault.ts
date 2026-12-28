import { readFile } from 'node:fs/promises'

const file=new URL('../fixtures/v1-repayment-vault.json',import.meta.url)
interface BeforeState { generation:string; revision:number; header:unknown; indexed:2 }
interface StoredRow { pk:string; data:string }
interface InstalledVault { release:string; version:number; phrase:string; state:BeforeState; rows:Record<string,StoredRow[]> }
export async function v1RepaymentVault():Promise<InstalledVault>{return JSON.parse(await readFile(file,'utf8'))}
/** Populate the original v2 store with byte-for-byte synthetic rows that V1
 * wrote. This never calls the current application or its backup/restore path. */
export async function installV1RepaymentVault(s:InstalledVault){
  const open=indexedDB.open('spendfolio-money-book',s.version)
  open.onupgradeneeded=()=>{
    const db=open.result
    db.createObjectStore('meta')
    for(const store of Object.keys(s.rows)){
      const table=db.createObjectStore(store,{keyPath:'pk'})
      if(store==='documents'||store==='entries'){
        table.createIndex('bucket',['g','b','o'])
        table.createIndex('lookup','x',{multiEntry:true})
      }
    }
  }
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)
  })
  try{
    const tx=db.transaction(['meta',...Object.keys(s.rows)],'readwrite')
    tx.objectStore('meta').put(s.state,'active')
    for(const [store,rows] of Object.entries(s.rows))for(const row of rows){
      const bytes=Uint8Array.from(atob(row.data),x=>x.charCodeAt(0))
      tx.objectStore(store).add({...row,data:bytes.buffer})
    }
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  }finally{db.close()}
}
