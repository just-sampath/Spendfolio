import type { Page } from '@playwright/test'

/** Use the real compact or desktop navigation, falling back to its All tools list. */
export async function nav(page:Page,name:string){
  const label=({Overview:'Today',Reports:'Insights',Settings:'Vault'} as Record<string,string>)[name]??name
  const primary=page.locator('.desk-nav, .mobile-nav, .mobile-tools').getByRole('button',{name:label,exact:true})
  const count=await primary.count()
  for(let i=0;i<count;i++) if(await primary.nth(i).isVisible()){await primary.nth(i).click();return}
  await page.locator('.desk-nav, .mobile-tools').getByRole('button',{name:'More sections',exact:true}).filter({visible:true}).click()
  await page.getByRole('dialog',{name:'All tools'}).getByRole('button',{name:label,exact:true}).click()
}
