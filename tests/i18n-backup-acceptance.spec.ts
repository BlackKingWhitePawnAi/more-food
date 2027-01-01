import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
import {holdIngredientWrite} from './idb-write-lock'

const localeKey='more-food:locale:v1'
const tableNames=['ingredients','products','photos','catalogueMeta','recipes','recipeItems','mealPlans','cookedBatches','stockLots','stockOperations','settings','receiptImports','receiptAliases','venues','menuImports','shareTransfers','cookingSeries','notifications','notificationSettings']
const labels={en:{settings:'Settings',close:'Close settings',choose:'Choose a backup to restore',verified:'Verified file:',confirm:'I confirm replacing all data',replace:'Replace data',outcome:'Backup restored.'},ru:{settings:'Настройки',close:'Закрыть настройки',choose:'Выбрать резервную копию для восстановления',verified:'Проверенный файл:',confirm:'Подтверждаю замену всех данных',replace:'Заменить данные',outcome:'Резервная копия восстановлена.'}} as const
const settings=(page:Page,locale:'en'|'ru')=>page.getByRole('dialog',{name:labels[locale].settings,exact:true})
const preference=(page:Page)=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)??'null'),localeKey)
async function records(page:Page,dbName:string,stores:readonly string[]){
 return page.evaluate(({dbName,stores})=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const open=indexedDB.open(dbName);open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(stores as string[],'readonly'),reads=stores.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(stores.map((name,i)=>[name,reads[i]!.result])))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{dbName,stores})
}
async function selectBackup(page:Page,locale:'en'|'ru',name:string,data:unknown){
 const dialog=settings(page,locale)
 await dialog.getByLabel(labels[locale].choose).setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
}
async function previewAndConfirm(page:Page,locale:'en'|'ru'){
 const dialog=settings(page,locale),replace=dialog.getByRole('button',{name:labels[locale].replace,exact:true})
 await expect(dialog.getByText(labels[locale].verified,{exact:false})).toBeVisible()
 await expect(replace).toBeDisabled()
 await dialog.getByRole('checkbox',{name:labels[locale].confirm}).check()
 await expect(replace).toBeEnabled()
 return replace
}
async function createIngredient(page:Page,name:string,annotate=false){
 await page.getByRole('button',{name:'Add',exact:true}).click()
 await page.getByRole('menuitem',{name:'Add ingredient',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'New ingredient',exact:true})
 await dialog.getByLabel('Name',{exact:true}).fill(name)
 if(annotate){
  const editor=dialog.getByTestId('original-language-editor')
  await editor.locator('summary').filter({hasText:/^Original text language$/}).click()
  const language=editor.getByRole('combobox',{name:'Name language',exact:true})
  await language.click();await language.fill('French')
  await editor.getByRole('option',{name:/^français(?: · French)?$/i}).click()
  await expect(dialog.getByLabel('Name',{exact:true})).toHaveAttribute('lang','fr')
 }
 await dialog.getByRole('button',{name:'Save',exact:true}).click()
 await expect(dialog).toHaveCount(0)
 await expect(page.getByText(name,{exact:true})).toBeVisible()
}

test.use({locale:'ru-RU'})
test('preview backups preserve language transaction boundaries, V16 compatibility and independent annotations',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']})))
 await page.goto('./')
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 await settings(page,'ru').getByRole('button',{name:'English',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await expect.poll(()=>preference(page)).toEqual({version:1,mode:'manual',locale:'en'})
 await settings(page,'en').getByRole('button',{name:labels.en.close}).click()
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Products',exact:true}).click()
 await createIngredient(page,'Pomme privée',true)
 const backupRecords=await records(page,'more-food',['ingredients'])
 const sidecar=()=>records(page,'more-food-original-text',['annotations'])
 await expect.poll(async()=> (await sidecar()).annotations?.length).toBe(1)
 const annotations=await sidecar()
 if(!annotations.annotations||annotations.annotations.length!==1)throw new Error('Expected exactly one persisted source-language annotation')
 expect(annotations.annotations[0]).toMatchObject({locale:'fr'})
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 const pending=page.waitForEvent('download')
 await settings(page,'en').getByRole('button',{name:'Download backup',exact:true}).click()
 const download=await pending,path=await download.path()
 expect(path).toBeTruthy()
 const v18=JSON.parse(await readFile(path!,'utf8'))
 expect(Object.keys(v18).sort()).toEqual(['exportedAt','format','localePreference','schemaVersion','tables'].sort())
 expect(v18).toMatchObject({format:'more-food.backup',schemaVersion:18,localePreference:{version:1,mode:'manual',locale:'en'}})
 expect(Object.keys(v18.tables).sort()).toEqual([...tableNames].sort())
 expect(v18.tables.ingredients).toEqual(backupRecords.ingredients)
 expect(JSON.stringify(v18)).not.toContain('sourceHash') // no receipt/menu data in this fixture
 const annotationRow=annotations.annotations[0] as {key:string;sourceHash:string;locale:string}
 expect(annotationRow.sourceHash).toMatch(/^[a-f0-9]{64}$/)
 expect(JSON.stringify(v18)).not.toContain(annotationRow.sourceHash)
 await expect(settings(page,'en').getByTestId('backup-outcome')).toContainText('Backup created.')
 await settings(page,'en').getByRole('button',{name:labels.en.close}).click()
 await createIngredient(page,'After backup sentinel')
 const culinaryTables=tableNames.filter(name=>!['notifications','notificationSettings'].includes(name))
 const changed=await records(page,'more-food',culinaryTables)
 expect(changed.ingredients).not.toEqual(backupRecords.ingredients)
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 await settings(page,'en').getByRole('button',{name:'Русский',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 await expect.poll(()=>preference(page)).toEqual({version:1,mode:'manual',locale:'ru'})
 // Invalid locale must reject before confirmation or touching culinary data.
 await selectBackup(page,'ru','invalid-v18.json',{...v18,localePreference:{version:1,mode:'manual',locale:'not_a_locale'}})
 await expect(settings(page,'ru').getByTestId('backup-error')).toContainText('Некорректная настройка языка в резервной копии.')
 await expect(settings(page,'ru').getByRole('button',{name:labels.ru.replace,exact:true})).toHaveCount(0)
 expect(await records(page,'more-food',culinaryTables)).toEqual(changed)
 expect(await preference(page)).toEqual({version:1,mode:'manual',locale:'ru'})
 expect(await sidecar()).toEqual(annotations)
 // A genuine IDB write lock keeps restore pending; language must remain RU
 // until the culinary transaction commits, not when the file is selected.
 await selectBackup(page,'ru','valid-v18.json',v18)
 const restore=await previewAndConfirm(page,'ru')
 const release=await holdIngredientWrite(page)
 try{
  await restore.click()
  await expect(settings(page,'ru').getByText('Обработка резервной копии…')).toBeVisible()
  expect(await preference(page)).toEqual({version:1,mode:'manual',locale:'ru'})
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
 }finally{await release()}
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await expect(settings(page,'en').getByTestId('backup-outcome')).toContainText(labels.en.outcome)
 expect(await records(page,'more-food',['ingredients'])).toEqual(backupRecords)
 expect(await preference(page)).toEqual(v18.localePreference)
 expect(await sidecar()).toEqual(annotations)
 // This fixture has no disposal history. V17 retains the locale preference; V16 lacks it.
 await selectBackup(page,'en','legacy-v17.json',{...v18,schemaVersion:17})
 await (await previewAndConfirm(page,'en')).click()
 await expect(settings(page,'en').getByTestId('backup-outcome')).toContainText(labels.en.outcome)
 await expect.poll(()=>preference(page)).toEqual(v18.localePreference)
 const legacy={...v18}
 delete legacy.localePreference
 await settings(page,'en').getByRole('button',{name:'Русский',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 await selectBackup(page,'ru','legacy-v16.json',{...legacy,schemaVersion:16})
 await (await previewAndConfirm(page,'ru')).click()
 await expect(settings(page,'ru').getByTestId('backup-outcome')).toContainText(labels.ru.outcome)
 expect(await preference(page)).toEqual({version:1,mode:'manual',locale:'ru'})
 expect(await records(page,'more-food',['ingredients'])).toEqual(backupRecords)
 expect(await sidecar()).toEqual(annotations)
 await page.reload()
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 expect(await sidecar()).toEqual(annotations)
})
