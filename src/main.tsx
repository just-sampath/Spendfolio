import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import './ui/styles.css'
import { App } from './ui/app'
const mount=document.getElementById('root')
if(mount)createRoot(mount).render(<App/>)
if(import.meta.env.PROD&&'serviceWorker' in navigator){
  window.addEventListener('load',()=>{void navigator.serviceWorker.register(new URL('./sw.js',location.href)).catch(()=>{})})
}
