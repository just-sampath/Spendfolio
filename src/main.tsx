import { createRoot } from 'react-dom/client'
import '@fontsource-variable/reddit-sans/wght.css'
import '@fontsource-variable/reddit-sans-condensed/wght.css'
import './ui/styles/tokens.css'
import './ui/shared/components/controls.css'
import './ui/styles/styles.css'
import './ui/styles/desk.css'
import './ui/styles/polish.css'
import './ui/features/entries/entry.css'
import './ui/features/overview/overview.css'
import './ui/features/accounts/accounts.css'
import './ui/features/statements/import/statement-import.css'
import './ui/features/statements/review/statement-reconciliation.css'
import { App } from './ui/shell/app'
import { showFieldMessages } from './ui/shared/forms/field-messages'
import { startOffline } from './ui/shared/device/offline'
import { RecoveryBoundary } from './ui/shared/components/recovery-boundary'
showFieldMessages(document)
const mount = document.getElementById('root')
if (mount)
  createRoot(mount, {
    onCaughtError: () => {
      /* Recovery keeps private exception details out of the console. */
    },
  }).render(
    <RecoveryBoundary scope="app">
      <App />
    </RecoveryBoundary>,
  )
window.addEventListener('load', () => {
  startOffline().catch(() => {
    /* It reports its own failures, and Settings shows them. */
  })
})
