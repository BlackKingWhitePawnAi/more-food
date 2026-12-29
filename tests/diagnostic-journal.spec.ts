import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
const key='more-food:diagnostics:v1:'
const keyV2='more-food:diagnostics:v2:'
async function download(page:Page){
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'})
 const card=settings.getByRole('region',{name:'Диагностический журнал'})
 expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 const pending=page.waitForEvent('download')
 await settings.getByRole('button',{name:'Скачать журнал',exact:true}).click()
 const file=await pending
 expect(file.suggestedFilename()).toMatch(/^more-food-diagnostics-.*\.json$/)
 return JSON.parse(await readFile((await file.path())!,'utf8'))
}
test('journal survives reload, exports only recent structured events, and makes no network request',async({page,context})=>{
 await page.addInitScript(({key})=>{
  if(!Object.keys(localStorage).some(k=>k.startsWith(key))){
   ;[
    {timestamp:new Date(Date.now()-25*3600_000).toISOString(),category:'scanner',action:'camera',status:'success',version:'0.1.0'},
    {timestamp:new Date(Date.now()-3600_000).toISOString(),category:'ocr',action:'recognize',status:'cancelled',version:'0.1.0',errorCode:'aborted',details:'SECRET_NAME<secret barcode>'}
  ].forEach((row,i)=>localStorage.setItem(key+'seed-'+i,JSON.stringify(row)))
  }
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
 expect(result).toMatchObject({schemaVersion:2,windowHours:24,app:{appVersion:'0.1.0'},bounds:{retentionHours:168}})
 expect(result.records).toEqual(expect.arrayContaining([
  expect.objectContaining({category:'catalogue',action:'saveIngredient',status:'success',durationMs:expect.any(Number)}),
  expect.objectContaining({category:'settings',action:'inspectBackup',status:'error',errorCode:'invalid'}),
  expect.objectContaining({category:'ocr',action:'recognize',status:'cancelled',errorCode:'aborted'})
 ]))
 expect(result.records.some((row:{action:string})=>row.action==='camera')).toBe(false)
 expect(JSON.stringify(result)).not.toContain('SECRET_NAME')
 expect(result.records.every((row:object)=>Object.keys(row).every(k=>['sourceSchemaVersion','timestamp','category','action','status','level','version','durationMs','errorCode','error','gitCommitSha','eventId','sessionId','traceId','spanId','parentSpanId','context','route'].includes(k)))).toBe(true)
 expect(requests.filter(url=>url.startsWith('http'))).toEqual([])
})
test('blocked journal storage does not block data creation and current session can download',async({page})=>{
 await page.addInitScript(({key})=>{
  const set=Storage.prototype.setItem
  Storage.prototype.setItem=function(k,v){if(k.startsWith(key))throw new DOMException('private storage','QuotaExceededError');return set.call(this,k,v)}
 },{key:keyV2})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await page.getByRole('button',{name:'Добавить ингредиент',exact:true}).click()
 await page.getByLabel('Название',{exact:true}).fill('Без журнала')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('Без журнала',{exact:true})).toBeVisible()
 await page.setViewportSize({width:320,height:740})
 await page.addStyleTag({content:'html{font-size:200%}'})
 const result=await download(page)
 expect(result.records).toEqual(expect.arrayContaining([expect.objectContaining({category:'catalogue',action:'saveIngredient',status:'success'})]))
 expect(JSON.stringify(result)).not.toContain('Без журнала')
})

test('stopping real scanner UI records cancellation rather than a fabricated success',async({page})=>{
 await page.addInitScript(()=>{
  Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
   const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120
   const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,160,120)
   const stream=canvas.captureStream(10),timer=setInterval(()=>ctx.fillRect(0,0,1,1),100)
   const track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track);track.stop=()=>{clearInterval(timer);stop()}
   return stream
  }})
 })
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
 const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
 await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await expect(scanner).not.toBeVisible()
 const result=await download(page)
 expect(result.records.filter((row:{category:string;action:string})=>row.category==='scanner'&&row.action==='camera'&&(row as {status?:string}).status!=='started')).toEqual([
  expect.objectContaining({status:'cancelled',errorCode:'aborted',durationMs:expect.any(Number),context:{reason:'userClosed'}})
 ])
})
