import {test,expect} from '@playwright/test'
import type {Page} from '@playwright/test'
import {nav} from './navigation'

async function openSample(page:Page){
  await page.goto('./');await page.getByRole('button',{name:'Explore with sample data'}).click();await nav(page,'Vault')
}
function editor(page:Page){
  const dialog=page.getByRole('dialog',{name:'Categories, merchants & tags'})
  const category=dialog.getByRole('group',{name:'Food & cafes',exact:true})
  return {dialog,category,picker:category.getByLabel('Food & cafes icon',{exact:true}),search:category.getByRole('searchbox',{name:'Search category icons'}),group:category.getByLabel('Icon group')}
}
async function openEditor(page:Page){
  await page.getByRole('button',{name:'Edit categories & suggestions'}).click()
  const e=editor(page);await e.picker.click();return e
}
async function capture(page:Page,name:string){
  if(process.env.SPENDFOLIO_CAPTURE_ICONS!=='1')return
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:'docs/screenshots/category-icons-'+name+'.jpg',type:'jpeg',quality:88,animations:'disabled'})
}

test('category icons are searchable, groupable, keyboard-selectable and visible on saved journal rows',async({page})=>{
  await page.setViewportSize({width:800,height:1280})
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await openSample(page)
  let e=await openEditor(page)
  await expect(e.category.locator('button[data-icon-choice]')).toHaveCount(157)
  await expect(e.category.getByText('157 icons',{exact:true})).toBeVisible()
  await capture(page,'tablet-browse')
  const rupee=e.category.getByRole('button',{name:'Rupee',exact:true})
  await rupee.focus();await page.keyboard.press('ArrowRight')
  const cash=e.category.getByRole('button',{name:'Cash',exact:true})
  await expect(cash).toBeFocused()
  await page.keyboard.press('Space');await expect(cash).toHaveAttribute('aria-pressed','true')
  await e.group.selectOption('Food & groceries')
  await e.search.fill('chai')
  await expect(e.category.getByRole('button',{name:'Coffee',exact:true})).toBeVisible()
  await expect(e.category.getByRole('button',{name:'Cash',exact:true})).toHaveCount(0)
  await e.search.fill('UPI');await expect(e.category.getByText('No icons match.',{exact:false})).toBeVisible()
  await e.group.selectOption('')
  const upi=e.category.getByRole('button',{name:'QR / UPI',exact:true})
  await expect(upi).toBeVisible()
  await upi.click();await expect(upi).toHaveAttribute('aria-pressed','true')
  await expect(e.category.locator('input[name=cat-icon]')).toHaveValue('upi')
  await e.dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(e.dialog).toHaveCount(0)
  await nav(page,'Activity');await page.getByLabel('Filter category').selectOption('food')
  const savedGlyph=page.locator('.entry-row svg[data-category-glyph=upi]').first()
  await expect(savedGlyph).toBeVisible()
  expect(await savedGlyph.evaluate(el=>(el as SVGGraphicsElement).getBBox().width)).toBeGreaterThan(12)
  await nav(page,'Vault');e=await openEditor(page)
  await expect(e.category.getByRole('button',{name:'QR / UPI',exact:true})).toHaveAttribute('aria-pressed','true')
  await e.search.fill('hospital')
  await page.keyboard.press('Enter');await expect(e.dialog).toBeVisible()
  await page.keyboard.press('Escape');await expect(e.search).toHaveCount(0);await expect(e.picker).toBeFocused()
  await e.dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(e.dialog).toHaveCount(0);await expect(page.getByRole('alertdialog',{name:'Discard this draft?'})).toHaveCount(0)
})

test('icon search and pen selection work offline without external image requests on a narrow viewport',async({page,context})=>{
  const external:string[]=[]
  page.on('request',request=>{if(!/^(http:\/\/127\.0\.0\.1:|blob:|data:)/.test(request.url()))external.push(request.url())})
  await page.setViewportSize({width:360,height:800})
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await openSample(page)
  await expect(page.getByText('Works offline. Required app files are saved on this device.',{exact:false})).toBeVisible()
  await context.setOffline(true)
  await openSample(page)
  const e=await openEditor(page)
  await e.search.fill('ai subscription')
  const result=e.category.getByRole('button',{name:'AI subscription',exact:true})
  await expect(result).toBeVisible();await result.scrollIntoViewIfNeeded()
  const hit=(await result.boundingBox())!
  expect(hit.height).toBeGreaterThanOrEqual(44);expect(hit.width).toBeGreaterThanOrEqual(44)
  const pen=await context.newCDPSession(page)
  const point={x:hit.x+hit.width/2,y:hit.y+hit.height/2,button:'left' as const,pointerType:'pen' as const,clickCount:1}
  await pen.send('Input.dispatchMouseEvent',{...point,type:'mousePressed',buttons:1})
  await pen.send('Input.dispatchMouseEvent',{...point,type:'mouseReleased',buttons:0})
  await expect(result).toHaveAttribute('aria-pressed','true')
  await expect(result.locator('svg[data-category-glyph=ai]')).toBeVisible()
  await capture(page,'phone-search')
  await e.dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(e.dialog).toHaveCount(0)
  expect(external).toEqual([])
})
