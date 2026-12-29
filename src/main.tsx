import { createRoot } from 'react-dom/client'
import '@fontsource-variable/reddit-sans/wght.css'
import '@fontsource-variable/reddit-sans-condensed/wght.css'
import './ui/tokens.css'
import './ui/styles.css'
import './ui/desk.css'
import './ui/polish.css'
import './ui/statement-import.css'
import './ui/statement-reconciliation.css'
import { App } from './ui/app'
import { startOffline } from './ui/offline'
const mount=document.getElementById('root')
if(mount)createRoot(mount).render(<App/>)
window.addEventListener('load',()=>{void startOffline()})
