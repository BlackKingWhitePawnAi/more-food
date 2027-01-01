import {readFile} from 'node:fs/promises'
import {test,expect,type Page} from '@playwright/test'
test.use({timezoneId:'Asia/Yekaterinburg'})
async function rows(page:Page){
 return page.evaluate(()=>new Promise<{id:string;deliveryStatus:string}[]>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,tx=db.transaction('notifications','readonly'),get=tx.objectStore('notifications').getAll();tx.oncomplete=()=>{db.close();resolve(get.result)};tx.onerror=()=>{db.close();reject(tx.error)}}
 }))
}
async function backup(page:Page){
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 return page.getByRole('region',{name:'Резервная копия',exact:true})
}
test('backup reminder first in-app, persisted schedule, manual export and no duplicate on reload',async({page,isMobile})=>{
 await page.clock.setFixedTime(new Date('2026-12-28T04:00:00Z'))
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  if(typeof Notification!=='undefined')Object.defineProperty(Notification,'permission',{configurable:true,get:()=> 'denied'})
 })
 await page.goto('./')
 await expect.poll(async()=> (await rows(page)).filter(row=>row.id==='backup_reminder:first')).toEqual([expect.objectContaining({id:'backup_reminder:first',deliveryStatus:'not_requested'})])
 await page.getByRole('button',{name:/^Уведомления/}).click()
 const center=page.getByRole('dialog',{name:'Центр уведомлений'})
 await center.getByRole('button',{name:/Создайте резервную копию/}).click()
 const dialog=page.getByRole('dialog',{name:'Настройки'})
 await expect(dialog).toBeVisible()
 const section=dialog.getByRole('region',{name:'Резервная копия',exact:true})
 const schedule=section.getByRole('region',{name:'Расписание резервных копий'})
 await expect(schedule).toContainText('ещё не создана')
 await schedule.getByRole('checkbox').check()
 await schedule.getByLabel('Каждые (дней)').fill('1')
 await schedule.getByLabel('Время',{exact:true}).fill('09:30')
 await schedule.getByRole('button',{name:'Сохранить расписание'}).click()
 await expect(schedule).toContainText('29.12.2026 · 09:30')
 if(isMobile){
  await page.setViewportSize({width:320,height:760})
  await page.addStyleTag({content:'html{font-size:200%}'})
  const layout=await section.evaluate(el=>({scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,overflowing:Array.from(el.querySelectorAll('label, input, button, p, small, section')).filter(child=>child.scrollWidth>child.clientWidth+1).map(child=>({tag:child.tagName,type:child.getAttribute('type'),scrollWidth:child.scrollWidth,clientWidth:child.clientWidth}))}))
  expect(layout.scrollWidth,JSON.stringify(layout.overflowing)).toBeLessThanOrEqual(layout.clientWidth+1)
 }
 await dialog.getByRole('button',{name:'Закрыть настройки'}).click()
 await page.clock.setFixedTime(new Date('2026-12-29T04:30:00Z'));await page.reload()
 await expect.poll(async()=> (await rows(page)).filter(row=>row.id.startsWith('backup_reminder:')).length).toBe(2)
 await page.reload()
 await expect.poll(async()=> (await rows(page)).filter(row=>row.id.startsWith('backup_reminder:')).length).toBe(2)
 const current=await backup(page),currentSchedule=current.getByRole('region',{name:'Расписание резервных копий'})
 await expect(currentSchedule).toContainText('30.12.2026 · 09:30')
 await expect(currentSchedule).toContainText('ещё не создана')
 const download=page.waitForEvent('download')
 await current.getByRole('button',{name:'Скачать копию'}).click()
 const file=await download
 expect(file.suggestedFilename()).toMatch(/^more-food-backup-.*\.json$/)
 const exported=JSON.parse(await readFile((await file.path())!,'utf8'))
 expect(exported.schemaVersion).toBe(18)
 expect(exported.localePreference).toEqual({version:1,mode:'system'})
 expect(exported.tables.notificationSettings[0].backupSchedule.lastExportAt).toBe(exported.exportedAt)
 await expect(currentSchedule).not.toContainText('ещё не создана')
 await currentSchedule.getByRole('checkbox').uncheck()
 await currentSchedule.getByRole('button',{name:'Сохранить расписание'}).click()
 await expect(currentSchedule).toContainText('выключено')
 await dialog.getByRole('button',{name:'Закрыть настройки'}).click()
 await page.clock.setFixedTime(new Date('2026-12-31T05:00:00Z'));await page.reload()
 expect((await rows(page)).filter(row=>row.id.startsWith('backup_reminder:'))).toHaveLength(2)
})
