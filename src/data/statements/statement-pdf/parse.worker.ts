import { LayoutError, parseStatementPages, printedCardEnding } from './layout'
import type { StatementPage } from './layout'
import type { LayoutMessage } from './protocol'

const host = globalThis as unknown as {
  onmessage: (e: MessageEvent<StatementPage[]>) => void
  postMessage: (value: LayoutMessage) => void
}
host.onmessage = ({ data: pages }) => {
  try {
    const data = parseStatementPages(pages),
      cardEnding = printedCardEnding(pages)
    host.postMessage({ data, ...(cardEnding ? { cardEnding } : {}) })
  } catch (error) {
    host.postMessage({ error: error instanceof LayoutError ? error.code : 'engine' })
  }
}
