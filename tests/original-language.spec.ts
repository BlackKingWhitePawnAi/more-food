import {expect,test,type Page,type Locator} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {openCatalogueCreate} from './catalogue-header-helper'
import {discardChangedDraft} from './question-helper'
import {chooseIngredient} from './search-select-helper'

async function openIngredients(page:Page){
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeEnabled({timeout:30_000})
}
async function sourceChoice(page:Page,dialog:Locator,language:RegExp){
 const editor=dialog.getByTestId('original-language-editor')
 await editor.locator(':scope > summary').click()
 await editor.getByRole('combobox',{name:'Язык: Название',exact:true}).click()
 await page.getByRole('option',{name:language}).click()
}
async function rows(page:Page){
 return page.evaluate(()=>new Promise<{ingredients:Array<{id:string;name:string}>;products:Array<{id:string;name:string;composition?:string}>;annotations:Array<{key:string;sourceHash:string;locale:string}>}>((resolve,reject)=>{
  const main=indexedDB.open('more-food')
  main.onerror=()=>reject(main.error)
  main.onsuccess=()=>{
   const db=main.result,tx=db.transaction(['ingredients','products'],'readonly'),items=tx.objectStore('ingredients').getAll(),products=tx.objectStore('products').getAll()
   tx.oncomplete=()=>{db.close();const metadata=indexedDB.open('more-food-original-text')
    metadata.onerror=()=>reject(metadata.error)
    metadata.onsuccess=()=>{const sidecar=metadata.result
     if(!sidecar.objectStoreNames.contains('annotations')){sidecar.close();resolve({ingredients:items.result,products:products.result,annotations:[]});return}
     const read=sidecar.transaction('annotations','readonly'),annotations=read.objectStore('annotations').getAll()
     read.oncomplete=()=>{sidecar.close();resolve({ingredients:items.result,products:products.result,annotations:annotations.result})};read.onerror=()=>reject(read.error)
    }
   };tx.onerror=()=>reject(tx.error)
  }
 }))
}
async function editIngredient(page:Page,name:string){
 const menuName='Действия ингредиента '+name
 await page.getByRole('button',{name:menuName,exact:true}).click()
 await page.getByRole('menu',{name:menuName,exact:true}).getByRole('menuitem',{name:'Изменить',exact:true}).click()
 return page.getByRole('dialog',{name:'Редактировать ингредиент',exact:true})
}

test('explicit original language stays separate, updates across tabs, archives without culinary changes',async({page,context,isMobile})=>{
 test.setTimeout(90_000)
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await context.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await openIngredients(page)
 const name='QA source pear'
 await openCatalogueCreate(page,'ingredient')
 const create=page.getByRole('dialog',{name:'Новый ингредиент',exact:true})
 await create.getByLabel('Название',{exact:true}).fill(name)
 await sourceChoice(page,create,/^English/)
 await create.getByRole('button',{name:'Сохранить',exact:true}).click()
 const heading=page.getByRole('heading',{name,exact:true})
 const card=page.locator('li').filter({has:heading})
 await expect(heading).toHaveAttribute('lang','en')
 await expect(card.getByText('Оригинал: English',{exact:true})).toBeVisible()
 const initial=await rows(page),ingredient=initial.ingredients.find(item=>item.name===name)!
 expect(initial.annotations).toHaveLength(1)
 expect(initial.annotations[0]).toMatchObject({key:JSON.stringify(['ingredient',ingredient.id,'name']),locale:'en'})
 expect(initial.annotations[0]!.sourceHash).toMatch(/^[a-f0-9]{64}$/)
 expect(JSON.stringify(initial.annotations)).not.toContain(name)

 // A cancelled metadata-only change must not update stored choice.
 const cancel=await editIngredient(page,name)
 await sourceChoice(page,cancel,/^русский/i)
 await page.keyboard.press('Escape');await discardChangedDraft(page)
 await expect(card.getByText('Оригинал: English',{exact:true})).toBeVisible()
 expect((await rows(page)).annotations).toEqual(initial.annotations)

 // Same-text annotation change in a second tab updates mounted original card.
 const other=await context.newPage();await openIngredients(other)
 const edit=await editIngredient(other,name)
 await sourceChoice(other,edit,/^русский/i)
 await edit.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(heading).toHaveAttribute('lang','ru')
 await expect(card.getByText(/Оригинал: русский/i)).toBeVisible()
 await other.close()
 const updated=await rows(page)
 expect(updated.annotations[0]!.locale).toBe('ru')
 // Explicit existing form Save may refresh updatedAt; source annotations do not change culinary values.
 const culinary=(items:typeof initial.ingredients)=>items.map(item=>{const rest={...item} as typeof item&{updatedAt?:string};delete rest.updatedAt;return rest})
 expect(culinary(updated.ingredients)).toEqual(culinary(initial.ingredients))

 // Separate explicit annotation archive. Conflicts are preserved, only new refs added.
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки',exact:true})
 const archive= settings.getByTestId('original-language-backup')
 await archive.locator(':scope > summary').click()
 const downloadPromise=page.waitForEvent('download')
 await archive.getByRole('button',{name:'Скачать пометки',exact:true}).click()
 const download=await downloadPromise,downloadPath=await download.path()
 expect(downloadPath).not.toBeNull()
 const exported=JSON.parse(await readFile(downloadPath!,'utf8'))
 expect(exported).toEqual({format:'more-food.original-text-annotations',version:1,annotations:updated.annotations})
 expect(JSON.stringify(exported)).not.toContain(name)
 const imported={...exported,annotations:[
  {...updated.annotations[0],locale:'en'},
  {key:JSON.stringify(['ingredient','fixture-sidecar-only','name']),sourceHash:'b'.repeat(64),locale:'fr'}
 ]}
 await archive.getByTestId('original-language-import-file').setInputFiles({name:'annotations.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))})
 await expect(page.getByText('Добавлено: 1; без изменений: 0; сохранено конфликтов: 1.',{exact:true}).first()).toBeVisible()
 expect((await rows(page)).ingredients).toEqual(updated.ingredients)
 expect((await rows(page)).annotations.find(row=>row.key===updated.annotations[0]!.key)?.locale).toBe('ru')
 await settings.getByRole('button',{name:'Закрыть настройки'}).click()

 // Editing source content without an explicit new annotation must not relabel it.
 const edited=await editIngredient(page,name)
 await sourceChoice(page,edited,/^English/)
 await edited.getByLabel('Название',{exact:true}).fill('QA edited source pear')
 await edited.getByRole('button',{name:'Сохранить',exact:true}).click()
 const changed=page.getByRole('heading',{name:'QA edited source pear',exact:true})
 await expect(changed).toBeVisible()
 await expect(changed).not.toHaveAttribute('lang','ru')
 const changedCard=page.locator('li').filter({has:changed})
 await expect(changedCard.getByText(/^Оригинал:/)).toHaveCount(0)
 const menuName='Действия ингредиента QA edited source pear'
 await page.getByRole('button',{name:menuName,exact:true}).click()
 await page.getByRole('menu',{name:menuName,exact:true}).getByRole('menuitem',{name:'Удалить',exact:true}).click()
 const confirm=page.getByRole('dialog',{name:'Удалить запись?'})
 await expect(confirm).toBeVisible()
 await confirm.getByRole('button',{name:'Удалить',exact:true}).click()
 await expect(changed).toHaveCount(0)
 await expect.poll(async()=>(await rows(page)).annotations.filter(row=>row.key===updated.annotations[0]!.key).length).toBe(0)
})

test('explicit product name and composition languages are independent, original values unchanged',async({page,context,isMobile})=>{
 test.setTimeout(60_000)
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await context.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await openIngredients(page)
 await openCatalogueCreate(page,'product')
 const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
 const name='QA Aceite original',composition='原材料: 食品'
 await dialog.getByLabel('Название',{exact:true}).fill(name)
 await dialog.getByLabel('Размер упаковки').fill('500')
 await dialog.getByLabel('Состав',{exact:true}).fill(composition)
 const editor=dialog.getByTestId('original-language-editor')
 await editor.locator(':scope > summary').click()
 await editor.getByRole('combobox',{name:'Язык: Название',exact:true}).click()
 await page.getByRole('option',{name:/^español/i}).click()
 await editor.getByRole('combobox',{name:'Язык: Состав',exact:true}).click()
 await page.getByRole('option',{name:/^日本語/}).click()
 await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
 const heading=page.getByRole('heading',{name,exact:true})
 const card=page.locator('li').filter({has:heading})
 await expect(heading.locator('[lang="es"]')).toHaveText(name)
 await expect(card.getByText(/Оригинал: español/i)).toBeVisible()
 const recorded=await rows(page),product=recorded.products.find(row=>row.name===name)!
 expect(product.composition).toBe(composition)
 expect(recorded.annotations.find(row=>row.key===JSON.stringify(['product',product.id,'name']))?.locale).toBe('es')
 expect(recorded.annotations.find(row=>row.key===JSON.stringify(['product',product.id,'composition']))?.locale).toBe('ja')
 expect(JSON.stringify(recorded.annotations)).not.toContain(composition)
 const action='Действия товара '+name
 await card.getByRole('button',{name:action,exact:true}).click()
 await page.getByRole('menu',{name:action,exact:true}).getByRole('menuitem',{name:'Изменить',exact:true}).click()
 const edit=page.getByRole('dialog',{name:'Редактировать товар',exact:true})
 await expect(edit.getByLabel('Название',{exact:true})).toHaveValue(name)
 await expect(edit.getByLabel('Состав',{exact:true})).toHaveValue(composition)
 await expect(edit.getByLabel('Состав',{exact:true})).toHaveAttribute('lang','ja')
 const editEditor=edit.getByTestId('original-language-editor')
 await editEditor.locator(':scope > summary').click()
 await expect(editEditor.getByRole('combobox',{name:'Язык: Название',exact:true})).toHaveValue(/español/i)
 await expect(editEditor.getByRole('combobox',{name:'Язык: Состав',exact:true})).toHaveValue(/日本語/)
 await page.keyboard.press('Escape')
 await expect(edit).toHaveCount(0)
 expect((await rows(page)).annotations).toEqual(recorded.annotations)
})
