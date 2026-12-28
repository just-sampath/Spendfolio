import { createRoot } from 'react-dom/client'
import '@fontsource-variable/reddit-sans/wght.css'
import '@fontsource-variable/reddit-sans-condensed/wght.css'
import './ui/tokens.css'
import './ui/styles.css'
import './ui/desk.css'
import { App } from './ui/app'
const mount=document.getElementById('root')
if(mount)createRoot(mount).render(<App/>)
if(import.meta.env.PROD&&'serviceWorker' in navigator){
  window.addEventListener('load',()=>{void navigator.serviceWorker.register(new URL('./sw.js',location.href)).catch(()=>{})})
}
