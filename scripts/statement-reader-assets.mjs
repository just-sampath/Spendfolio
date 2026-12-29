import { cp, copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const packages=join(root,'node_modules')
const dest=join(root,'public','statement-reader-v1')
await mkdir(dest,{recursive:true})
const pdf=join(packages,'pdfjs-dist')
for(const name of ['cmaps','standard_fonts','iccs','wasm'])await cp(join(pdf,name),join(dest,name),{recursive:true,filter:s=>!s.includes('quickjs-eval')})
const tesseract=join(packages,'tesseract.js'),core=join(packages,'tesseract.js-core')
for(const [from,to] of [
  [join(pdf,'LICENSE'),'PDFJS-LICENSE.txt'],
  [join(tesseract,'LICENSE.md'),'TESSERACT-LICENSE.txt'],
  [join(core,'LICENSE'),'TESSERACT-CORE-LICENSE.txt'],
  [join(tesseract,'dist','worker.min.js'),'ocr-worker.js'],
  ...['tesseract-core-lstm','tesseract-core-simd-lstm'].flatMap(name=>['.js','.wasm'].map(ext=>[join(core,name+ext),name+ext])),
  [join(packages,'@tesseract.js-data','eng','4.0.0_best_int','eng.traineddata.gz'),'eng.traineddata.gz'],
  [join(tesseract,'dist','worker.min.js.LICENSE.txt'),'TESSERACT-WORKER-LICENSE.txt'],
])await copyFile(from,join(dest,to))
