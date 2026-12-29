import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
const key='more-food:diagnostics:v1'
async function download(page:Page){
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'})
 const pending=page.waitForEvent('download')
 await settings.getByRole('button',{name:'Скачать журнал',exact:true}).click()
 const file=await pending
 expect(file.suggestedFilename()).toMatch(/^more-food-diagnostics-.*\.json$/)
 return JSON.parse(await readFile((await file.path())!,'utf8'))
}
test('journal survives reload, exports only recent structured events, and makes no network request',async({page,context})=>{
 await page.addInitScript(({key})=>{
  if(localStorage.getItem(key)===null)localStorage.setItem(key,JSON.stringify([
    {timestamp:new Date(Date.now()-25*3600_000).toISOString(),category:'scanner',action:'camera',status:'success',version:'0.1.0'},
    {timestamp:new Date(Date.now()-3600_000).toISOString(),category:'ocr',action:'recognize',status:'cancelled',version:'0.1.0',errorCode:'aborted',details:'SECRET_NAME<secret barcode>'}
  ]))
 },{key})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await page.getByRole('button',{name:'Добавить ингредиент',exact:true}).click()
 await page.getByLabel('Название',{exact:true}).fill('SECRET_NAME для диагностического теста')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('SECRET_NAME для диагностического теста',{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 await page.getByRole('dialog',{name:'Настройки'}).getByLabel('Выбрать резервную копию для восстановления').setInputFiles({name:'SECRET_NAME.json',mimeType:'application/json',buffer:Buffer.from('{SECRET_NAME}')})
 await expect(page.getByTestId('backup-error')).toContainText('Данные приложения не изменены')
 await page.reload()
 const requests:string[]=[]
 page.on('request',request=>{requests.push(request.url())})
 await context.setOffline(true)
 const result=await download(page)
 expect(result).toMatchObject({schemaVersion:1,windowHours:24})
 expect(result.records).toEqual(expect.arrayContaining([
  expect.objectContaining({category:'catalogue',action:'saveIngredient',status:'success',durationMs:expect.any(Number)}),
  expect.objectContaining({category:'settings',action:'inspectBackup',status:'error',errorCode:'invalid'}),
  expect.objectContaining({category:'ocr',action:'recognize',status:'cancelled',errorCode:'aborted'})
 ]))
 expect(result.records.some((row:{action:string})=>row.action==='camera')).toBe(false)
 expect(JSON.stringify(result)).not.toContain('SECRET_NAME')
 expect(result.records.every((row:object)=>Object.keys(row).every(k=>['timestamp','category','action','status','version','durationMs','errorCode'].includes(k)))).toBe(true)
 expect(requests.filter(url=>url.startsWith('http'))).toEqual([])
})
test('blocked journal storage does not block data creation and current session can download',async({page})=>{
 await page.addInitScript(({key})=>{
  const set=Storage.prototype.setItem
  Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('private storage','QuotaExceededError');return set.call(this,k,v)}
 },{key})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await page.getByRole('button',{name:'Добавить ингредиент',exact:true}).click()
 await page.getByLabel('Название',{exact:true}).fill('Без журнала')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('Без журнала',{exact:true})).toBeVisible()
 const result=await download(page)
 expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({category:'catalogue',action:'saveIngredient',status:'success'})]))
 expect(JSON.stringify(result)).not.toContain('Без журнала')
})
