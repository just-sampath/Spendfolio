import { LayoutError, parseStatementPages } from './layout'
import type { StatementPage } from './layout'
import type { LayoutMessage } from './protocol'

const host=globalThis as unknown as {
  onmessage:(e:MessageEvent<StatementPage[]>)=>void
  postMessage:(value:LayoutMessage)=>void
}
host.onmessage=({data:pages})=>{
  try{host.postMessage({data:parseStatementPages(pages)})}
  catch(error){host.postMessage({error:error instanceof LayoutError?error.code:'engine'})}
}
