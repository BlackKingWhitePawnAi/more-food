import { expect,test,type Page } from '@playwright/test'
import { openTextImport,parseTextImport,startIngredients,confirmIngredient,saveImport } from './recipe-import-helper'
import type { OutgoingTransferRecord } from '../src/infrastructure/sharing/records'
import type { RecipeRecord,RecipeItemRecord } from '../src/infrastructure/recipes/types'

async function records(page:Page):Promise<{recipes:RecipeRecord[];items:RecipeItemRecord[];transfers:OutgoingTransferRecord[]}>{
  return page.evaluate(()=>new Promise<{recipes:RecipeRecord[];items:RecipeItemRecord[];transfers:OutgoingTransferRecord[]}>((resolve,reject)=>{
    const req=indexedDB.open('more-food')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(['recipes','recipeItems','shareTransfers'],'readonly')
      const recipes=tx.objectStore('recipes').getAll(),items=tx.objectStore('recipeItems').getAll(),transfers=tx.objectStore('shareTransfers').getAll()
      tx.onerror=()=>{db.close();reject(tx.error)}
      tx.oncomplete=()=>{db.close();resolve({recipes:recipes.result,items:items.result,transfers:transfers.result})}
    }
  }))
}

async function importExact(page:Page,title:string,quantity:string){
  const wizard=await openTextImport(page)
  await parseTextImport(wizard,`${title} (2 порции)\nГречка — ${quantity} г\nСмешать всё.`)
  await startIngredients(wizard)
  await confirmIngredient(wizard)
  await saveImport(wizard)
  await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible()
}

test('recipe QR shows recipient update, explicit safe legacy mode creates new immutable QR, normal recipe stays one tap',async({page,isMobile})=>{
  test.setTimeout(90000)
  if(isMobile)await page.setViewportSize({width:393,height:852})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await importExact(page,'Точный QR','100')
  const before=await records(page)
  const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Точный QR',exact:true})})
  await card.getByRole('button',{name:'Поделиться',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Поделиться через QR'})
  await expect(dialog.getByText('Для QR с исходными сведениями получателю нужно обновить приложение.')).toBeVisible()
  const mode=dialog.getByRole('checkbox',{name:'QR для старой версии'})
  await expect(mode).not.toBeChecked()
  await expect(dialog.getByRole('img',{name:/^QR /})).toBeVisible()
  await expect.poll(async()=> (await records(page)).transfers.length).toBe(1)
  const full=(await records(page)).transfers[0]!
  expect(full.envelope.kind).toBe('recipe')
  if(full.envelope.kind!=='recipe')throw Error()
  expect(full.envelope.payload.recipe.ingredientIntents).toHaveLength(1)
  await mode.check()
  await expect(dialog.getByText('Совместимый QR: количества сохранены, история уточнений исключена.')).toBeVisible()
  await expect(dialog.getByRole('img',{name:/^QR /})).toBeVisible()
  await expect(mode).toBeEnabled()
  await expect.poll(async()=> (await records(page)).transfers.length).toBe(2)
  const fallback=(await records(page)).transfers.find(r=>r.id!==full.id)!
  expect(fallback.selection).toMatchObject({compatibleWithoutEvidence:true})
  expect(fallback.envelope.kind).toBe('recipe')
  if(fallback.envelope.kind!=='recipe')throw Error()
  expect(fallback.envelope.payload.recipe).not.toHaveProperty('ingredientIntents')
  expect(fallback.envelope.payload.recipe.items).toEqual(full.envelope.payload.recipe.items)
  expect(fallback.envelope.payload.recipe.instructions).toEqual(full.envelope.payload.recipe.instructions)
  await mode.uncheck()
  await expect(dialog.getByText('Для QR с исходными сведениями получателю нужно обновить приложение.')).toBeVisible()
  await expect(dialog.getByRole('img',{name:/^QR /})).toBeVisible()
  await expect(mode).toBeEnabled()
  await expect.poll(async()=> (await records(page)).transfers.length).toBe(3)
  const after=await records(page)
  const regenerated=after.transfers.find(r=>r.id!==full.id&&r.id!==fallback.id)!
  if(regenerated.envelope.kind!=='recipe')throw Error()
  expect(regenerated.envelope.payload.recipe).toEqual(full.envelope.payload.recipe)
  expect(after.recipes).toEqual(before.recipes)
  expect(after.items).toEqual(before.items)
  await dialog.getByRole('button',{name:'Закрыть',exact:true}).click()
  // Create an old-format ordinary recipe record by copying the validated
  // normalized fixture without source evidence. Reopen the normal app UI.
  await page.evaluate(({recipe,items})=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['recipes','recipeItems'],'readwrite')
      const {ingredientIntents:_evidence,...legacy}=recipe;void _evidence
      tx.objectStore('recipes').add({...legacy,id:'ordinary-qr',title:'Обычный QR'})
      for(const item of items)tx.objectStore('recipeItems').add({...item,id:'ordinary-'+item.id,recipeId:'ordinary-qr'})
      tx.onerror=()=>{db.close();reject(tx.error)};tx.oncomplete=()=>{db.close();resolve()}
    }
  }),{recipe:before.recipes.find(r=>r.title==='Точный QR')!,items:before.items.filter(r=>r.recipeId===before.recipes.find(x=>x.title==='Точный QR')!.id)})
  await page.reload()
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('article').filter({has:page.getByRole('heading',{name:'Обычный QR',exact:true})}).getByRole('button',{name:'Поделиться',exact:true}).click()
  await expect(dialog.getByRole('img',{name:/^QR /})).toBeVisible()
  await expect(mode).toHaveCount(0)
  await expect(dialog.getByText(/получателю нужно обновить/)).toHaveCount(0)
})

test('recipe QR with range estimate requires updated recipient and cannot produce a misleading compatible code',async({page,isMobile})=>{
  test.setTimeout(60000)
  if(isMobile)await page.setViewportSize({width:393,height:852})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await importExact(page,'Оценочный QR','90–110')
  await page.getByRole('article').filter({has:page.getByRole('heading',{name:'Оценочный QR',exact:true})}).getByRole('button',{name:'Поделиться',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Поделиться через QR'})
  await expect(dialog.getByText('Есть оценочные количества. Для этого рецепта получателю нужно обновить приложение.')).toBeVisible()
  await expect(dialog.getByRole('checkbox',{name:'QR для старой версии'})).toHaveCount(0)
  await expect(dialog.getByRole('img',{name:/^QR /})).toBeVisible()
  const state=await records(page);expect(state.transfers).toHaveLength(1)
  const envelope=state.transfers[0]!.envelope
  if(envelope.kind!=='recipe')throw Error()
  expect(envelope.payload.recipe.ingredientIntents?.[0]?.sourceQuantity.kind).toBe('range')
})
