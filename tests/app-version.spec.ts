import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
import {releaseVersion} from './release-version-helper'

async function openSettings(page:Page){
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'})
 const version=settings.getByTestId('app-version')
 await version.scrollIntoViewIfNeeded()
 await expect(version).toBeVisible()
 await expect(version).toHaveText('Версия '+releaseVersion)
 return settings
}
for(const base of ['http://127.0.0.1:4173/','http://127.0.0.1:4174/more-food/']){
 test('release version in settings and diagnostics survives a cold offline launch '+base,async({page,context,isMobile})=>{
  await page.goto(base)
  await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
  await expect.poll(()=>page.evaluate(()=>Boolean(navigator.serviceWorker.controller))).toBe(true)
  if(isMobile){await page.setViewportSize({width:320,height:800});await page.addStyleTag({content:'html{font-size:200%}'})}
  const settings=await openSettings(page)
  const version=settings.getByTestId('app-version')
  expect(await version.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await settings.getByRole('button',{name:'Закрыть настройки'}).click()
  await context.setOffline(true)
  await page.reload()
  await openSettings(page)
  const pending=page.waitForEvent('download')
  await settings.getByRole('button',{name:'Скачать журнал',exact:true}).click()
  const result=JSON.parse(await readFile((await (await pending).path())!,'utf8'))
  expect(result.app.appVersion).toBe(releaseVersion)
  expect(result.runtime.serviceWorker).toMatchObject({controlled:true,activeAppVersion:releaseVersion,activeVersion:expect.stringMatching(/^[0-9a-f]{24}$/)})
  expect(result.runtime.serviceWorker.activeVersion).not.toBe(releaseVersion)
  expect(result.records.filter((record:{sourceSchemaVersion:number})=>record.sourceSchemaVersion===2).every((record:{version:string})=>record.version===releaseVersion)).toBe(true)
 })
}
