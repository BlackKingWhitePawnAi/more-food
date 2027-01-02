import {expect,test,type Page,type Route} from '@playwright/test'
import {presentBarcode} from './barcode-camera-helper'
import {chooseIngredient} from './search-select-helper'

const api='https://world.openfoodfacts.org/api/v3.6/product/**'
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}
const modelRequests=(page:Page)=>{
 const requests:string[]=[]
 page.context().on('request',request=>{
  const path=new URL(request.url()).pathname
  if(/\/i18n\/bergamot\/|bergamot-translator-worker\.(?:js|wasm)|\/model\.[^/]+\.intgemm/i.test(path))requests.push(request.url())
 })
 return requests
}
async function noMachineModels(page:Page,requests:string[]){
 expect(requests).toEqual([])
 expect((await page.evaluate(()=>caches.keys())).filter(name=>name.includes('bergamot'))).toEqual([])
}
async function ready(page:Page,isMobile:boolean){
 const machine=modelRequests(page)
 await page.addInitScript(()=>{
  const key='more-food:locale:v1'
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 })
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.goto('./')
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 return machine
}
async function records(page:Page){
 return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,names=['recipes','recipeItems','products','stockLots','stockOperations'],tx=db.transaction(names,'readonly'),rows=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,index)=>[name,rows[index]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
async function switchToRussian(page:Page){
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Русский',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 await page.getByRole('dialog',{name:'Настройки',exact:true}).getByRole('button',{name:'Закрыть настройки'}).click()
}
async function offResponse(route:Route,status:number,body:unknown){
 if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
 return route.fulfill({status,headers:cors,json:body})
}
async function openScanner(page:Page,code:string){
 await expect(page.getByRole('button',{name:'Open scanner',exact:true})).toBeEnabled()
 // Existing test harness replaces only camera hardware: real barcode pixels
 // are decoded by the app, not a guessed/forced scanner result.
 await presentBarcode(page,code)
 await page.getByRole('button',{name:'Open scanner',exact:true}).click()
 const scanner=page.getByRole('dialog',{name:'Scanner',exact:true})
 await expect(scanner.getByRole('region',{name:'Scan result'})).toContainText('GTIN: '+code,{timeout:30000})
 return scanner
}
test.use({locale:'en-US'})

test('English recipe create and edit validation focuses the real fields; raw title and instructions survive language switching',async({page,isMobile})=>{
 const machine=await ready(page,isMobile)
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
 await page.getByTestId('tour-recipes-new').click()
 await page.getByRole('menu',{name:'Add',exact:true}).getByRole('menuitem',{name:'Add recipe',exact:true}).click()
 const form=page.getByRole('dialog',{name:'New recipe',exact:true})
 const title=form.getByLabel('Recipe name',{exact:true}),servings=form.getByLabel('Servings',{exact:true}),amount=form.getByLabel('Amount 1',{exact:true})
 const save=form.getByRole('button',{name:'Save recipe',exact:true})
 async function dismissValidation(scope:import('@playwright/test').Locator,text:string){
  const notice=scope.locator('[data-notice-visible=true]').filter({hasText:text})
  await expect(notice).toBeVisible()
  await notice.getByRole('button',{name:'Close notification',exact:true}).click()
  await expect(notice).toHaveCount(0)
 }
 await save.click()
 await expect(page.getByRole('alert')).toContainText('Recipe was not saved. Enter the recipe name.')
 await expect(title).toBeFocused()
 await expect(title).toHaveAttribute('aria-invalid','true')
 await expect(title).toHaveAccessibleDescription('Enter the recipe name.')
 await dismissValidation(form,'Enter the recipe name.')
 const rawTitle='Recette — исходное имя',rawInstructions='Faire cuire. Не переводить этот текст.'
 await title.fill(rawTitle)
 await servings.fill('')
 await save.click()
 await expect(page.getByRole('alert').filter({hasText:'Enter a positive serving count.'})).toBeVisible()
 await expect(servings).toBeFocused()
 await expect(servings).toHaveAttribute('aria-invalid','true')
 await dismissValidation(form,'Enter a positive serving count.')
 await servings.fill('2')
 await amount.fill('125')
 await save.click()
 await expect(page.getByRole('alert').filter({hasText:'Choose an ingredient from the catalogue.'})).toBeVisible()
 const missingIngredient=form.getByRole('combobox',{name:'Ingredient 1',exact:true})
 await expect(missingIngredient).toBeFocused()
 await expect(missingIngredient).toHaveAttribute('aria-invalid','true')
 await dismissValidation(form,'Choose an ingredient from the catalogue.')
 await chooseIngredient(form,'Ingredient 1','Dry buckwheat groats')
 await amount.fill('')
 await save.click()
 await expect(page.getByRole('alert').filter({hasText:'Item 1:'})).toBeVisible()
 await expect(amount).toBeFocused()
 await expect(amount).toHaveAttribute('aria-invalid','true')
 await dismissValidation(form,'Item 1:')
 await expect(title).toHaveValue(rawTitle)
 await amount.fill('125')
 await form.getByLabel('Cooking instructions (optional)',{exact:true}).fill(rawInstructions)
 expect((await records(page)).recipes).toEqual([])
 await save.click()
 await expect(form).toHaveCount(0)
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:rawTitle,exact:true})})
 await expect(card).toBeVisible()
 await expect(page.getByRole('status').filter({hasText:'Recipe “'+rawTitle+'” saved.'}).first()).toBeVisible()
 await card.locator('summary').filter({hasText:/^Cooking instructions$/}).click()
 await expect(card.getByText(rawInstructions,{exact:true})).toBeVisible()
 const before=await records(page)
 expect(before.recipes).toHaveLength(1)
 const original=before.recipes?.[0]
 if(!original)throw new Error('Expected exactly one saved recipe record')
 expect(original).toMatchObject({title:rawTitle,instructions:rawInstructions,servings:2})
 await card.getByRole('button',{name:'Edit recipe',exact:true}).click()
 const edit=page.getByRole('dialog',{name:'Edit recipe',exact:true})
 await expect(edit.getByLabel('Recipe name',{exact:true})).toHaveValue(rawTitle)
 await expect(edit.getByLabel('Cooking instructions (optional)',{exact:true})).toHaveValue(rawInstructions)
 const editAmount=edit.getByLabel('Amount 1',{exact:true})
 await editAmount.fill('0')
 await edit.getByRole('button',{name:'Save recipe',exact:true}).click()
 await expect(page.getByRole('alert').filter({hasText:'Item 1:'})).toBeVisible()
 await expect(editAmount).toBeFocused()
 await expect(editAmount).toHaveAttribute('aria-invalid','true')
 await dismissValidation(edit,'Item 1:')
 expect(await records(page)).toEqual(before)
 await editAmount.fill('150')
 await edit.getByRole('button',{name:'Save recipe',exact:true}).click()
 await expect(edit).toHaveCount(0)
 const after=await records(page)
 expect(after.recipes).toHaveLength(1)
 expect(after.recipes?.[0]).toMatchObject({id:original.id,title:rawTitle,instructions:rawInstructions})
 expect(after.recipeItems?.[0]).toMatchObject({normalizedQty:{milli:150000,unit:'g'}})
 await switchToRussian(page)
 await expect(page.getByRole('heading',{name:rawTitle,exact:true})).toBeVisible()
 expect(await records(page)).toEqual(after)
 await noMachineModels(page,machine)
})

test('English smart scanner OFF miss uses localized error state and still offers manual action; no writes',async({page,isMobile})=>{
 const machine=await ready(page,isMobile),code='4601234567893'
 const before=await records(page),requests:string[]=[]
 await page.route(api,route=>{
  if(route.request().method()==='GET'){requests.push(new URL(route.request().url()).pathname);expect(route.request().postData()).toBeNull()}
  return offResponse(route,404,{status:'failure'})
 })
 const scanner=await openScanner(page,code)
 await expect(scanner.getByTestId('scanner-off-outcome')).toHaveText('Product not found in Open Food Facts. You can enter the product manually.')
 await expect(scanner.getByRole('region',{name:'Open Food Facts draft'})).toHaveCount(0)
 await expect(scanner.getByRole('button',{name:'Create product',exact:true})).toBeEnabled()
 await expect(scanner.getByRole('button',{name:'Buy',exact:true})).toBeEnabled()
 expect(requests).toEqual(['/api/v3.6/product/'+code+'.json'])
 expect(await records(page)).toEqual(before)
 await scanner.getByRole('button',{name:'Create product',exact:true}).click()
 const product=page.getByRole('dialog',{name:'New product',exact:true})
 await expect(product.getByLabel('Name',{exact:true})).toHaveValue('')
 expect(await records(page)).toEqual(before)
 await product.getByRole('button',{name:'Cancel',exact:true}).click()
 await expect(scanner).toBeVisible()
 await scanner.getByRole('button',{name:'Close scanner',exact:true}).click()
 await expect(scanner).toHaveCount(0)
 await switchToRussian(page)
 await noMachineModels(page,machine)
})

test('English smart scanner renders OFF missing-field guidance and preserves the original product name in its draft',async({page,isMobile})=>{
 const machine=await ready(page,isMobile),code='4640164718685',raw='Épices — приправа'
 const before=await records(page),requests:string[]=[]
 await page.route(api,route=>{
  if(route.request().method()==='GET'){requests.push(new URL(route.request().url()).pathname);expect(route.request().postData()).toBeNull()}
  return offResponse(route,200,{status:'success',product:{code,product_name_ru:raw,product_quantity:500,product_quantity_unit:'g',quantity:'500 g',
   nutrition:{input_sets:[{source:'packaging',preparation:'as_sold',per:'100g',per_quantity:100,per_unit:'g',nutrients:{'energy-kcal':{value:120,unit:'kcal'},proteins:{value:22,unit:'g'}}}]}}})
 })
 const scanner=await openScanner(page,code)
 const preview=scanner.getByRole('region',{name:'Open Food Facts draft'})
 await expect(preview.getByText(raw,{exact:true})).toBeVisible()
 await expect(preview.getByText('Not filled',{exact:true})).toBeVisible()
 for(const field of ['Brand','Ingredients','Fat','Carbohydrates'])await expect(preview.getByText(field,{exact:true})).toBeVisible()
 expect(requests).toEqual(['/api/v3.6/product/'+code+'.json'])
 expect(await records(page)).toEqual(before)
 await scanner.getByRole('button',{name:'Create product',exact:true}).click()
 const form=page.getByRole('dialog',{name:'New product',exact:true})
 await expect(form.getByLabel('Name',{exact:true})).toHaveValue(raw)
 await expect(form.getByLabel('Package size',{exact:true})).toHaveValue('500')
 expect(await records(page)).toEqual(before)
 await noMachineModels(page,machine)
})

test('English manual label extraction requires valid values and review, retains original fields, and does not invoke a recognition model',async({page,isMobile})=>{
 const machine=await ready(page,isMobile)
 const recognitionRequests:string[]=[]
 page.context().on('request',request=>{if(/\/ocr\/(?:lang|paddle)\/|\.traineddata(?:\.gz)?(?:$|\?)/.test(request.url()))recognitionRequests.push(request.url())})
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Products',exact:true}).click()
 await page.getByRole('button',{name:'Recognize label photo',exact:true}).click()
 const label=page.getByRole('region',{name:'Label recognition'})
 const before=await records(page)
 const raw='Наименование: Étiquette — исходник\nМасса нетто: 100 г\nПищевая ценность на 100 г\nБелки: 2 г'
 await label.getByLabel('Front text',{exact:true}).fill(raw)
 await label.getByRole('button',{name:'Extract fields from text',exact:true}).click()
 const name=label.getByRole('textbox',{name:'Product name',exact:true}),net=label.getByRole('textbox',{name:'Net amount',exact:true})
 await expect(name).toHaveValue('Étiquette — исходник')
 await expect(net).toHaveValue('100')
 await name.fill('Mon produit — исходное имя')
 await net.fill('-1')
 const confirmation=label.getByRole('checkbox',{name:/I checked the name, net amount/})
 await confirmation.check()
 const apply=label.getByRole('button',{name:'Confirm and open product card',exact:true})
 await apply.click()
 await expect(page.getByRole('alert').filter({hasText:'Enter a positive net amount.'})).toBeVisible()
 await expect(net).toBeFocused()
 await expect(net).toHaveAttribute('aria-invalid','true')
 await expect(net).toHaveAccessibleDescription('Enter a positive net amount.')
 await net.fill('125')
 await confirmation.check()
 await apply.click()
 await expect(label).toHaveCount(0)
 const catalogue=page.getByRole('region',{name:'Product catalogue'})
 await expect(catalogue.getByRole('textbox',{name:'Name',exact:true})).toHaveValue('Mon produit — исходное имя')
 await expect(catalogue.getByLabel('Package size',{exact:true})).toHaveValue('125')
 expect(await records(page)).toEqual(before)
 expect(recognitionRequests).toEqual([])
 await noMachineModels(page,machine)
})
