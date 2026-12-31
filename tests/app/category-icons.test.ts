import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CategoryIcon } from '../../src/ui/shared/components/category-icon'
import { categoryIconShapes } from '../../src/ui/shared/components/category-icon-shapes'
import { categoryIconCount, iconGroups, iconName, searchIcons } from '../../src/ui/features/entries/fields/category-icon-search'
import { defaultCatalog } from '../../src/domain/core/model'
import { Book } from '../support/book'

test('category picker metadata covers the whole bounded local icon collection and all earlier IDs',()=>{
  const choices=iconGroups.flatMap(g=>g.icons.map(x=>x.id))
  assert.equal(categoryIconCount,157)
  assert.equal(iconGroups.length,10)
  assert.equal(new Set(choices).size,choices.length)
  assert.deepEqual(choices.toSorted(),Object.keys(categoryIconShapes).toSorted())
  for(const id of new Set([...defaultCatalog().categories.map(c=>c.icon),'meal','health','gift','study','tech','film'])){
    assert.ok(choices.includes(id),id)
    const svg=renderToStaticMarkup(createElement(CategoryIcon,{name:id}))
    assert.ok(svg.includes('data-category-glyph="'+id+'"'),id)
    assert.doesNotMatch(svg,/\b(?:href|src)=/)
  }
  assert.match(renderToStaticMarkup(createElement(CategoryIcon,{name:"__proto__"})),/data-category-glyph="dot"/)
  assert.ok(gzipSync(JSON.stringify(categoryIconShapes)).byteLength<16*1024,'Pack only the curated glyphs')
})

test('plain-language and Indian aliases, diacritics and groups select the intended icon',()=>{
  const ids=(term:string,group='')=>searchIcons(term,group).flatMap(g=>g.icons.map(x=>x.id))
  for(const [term,id] of [['café','coffee'],['kirana','basket'],['UPI','upi'],['₹','rupee'],['AI subscription','ai'],['chai','coffee'],['emi','card'],['auto rickshaw','cab']]){
    assert.ok(ids(term).includes(id),term)
  }
  assert.deepEqual(ids('qr upi','Food & groceries'),[])
  assert.deepEqual(ids('qr upi','Money & payments'),['upi'])
  assert.equal(iconName('not yet available'),'General')
  assert.deepEqual(ids('qzy404'),[])
})

test('new icon IDs persist in categories and remain valid in a restorable book',async()=>{
  const b=new Book()
  const original=defaultCatalog().categories
  const cat=original.map(c=>c.id==='food'?{...c,icon:'upi'}:c)
  await b.run({type:'catalog',categories:cat})
  const saved=(await b.ledger.book()).categories
  assert.equal(saved.find(c=>c.id==='food')?.icon,'upi')
  assert.equal(saved.find(c=>c.id==='home')?.icon,'house')
  await b.restorable()
})
