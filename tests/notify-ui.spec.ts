import { expect,test } from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import { createServer, type ViteDevServer } from 'vite'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

let server:ViteDevServer
let base:string
let cacheDir:string
test.beforeAll(async()=>{
  cacheDir=await mkdtemp(join(tmpdir(),'more-food-notify-test-'))
  server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false},cacheDir,clearScreen:false})
  await server.listen()
  base='http://127.0.0.1:'+((server.httpServer?.address() as AddressInfo).port)
})
test.afterAll(async()=>{await server?.close();if(cacheDir)await rm(cacheDir,{recursive:true,force:true})})

test('stable live regions follow actual reverse-DOM modal order, ignore nonmodal, and clear old success on persistent error',async({page})=>{
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  const target=page.locator('[data-notification-target]')
  const polite=page.locator('[data-live-polite]')
  const assertive=page.locator('[data-live-assertive]')
  await expect(polite).toHaveText('')
  await expect(assertive).toHaveText('')
  // Keep a DOM identity marker to prove portal target children never remount.
  await polite.evaluate(e=>e.setAttribute('data-identity','stable'))
  await page.getByRole('button',{name:'Открыть немодальный'}).click()
  await page.getByRole('button',{name:'Показать успех'}).click()
  await expect(polite).toHaveText('Успех')
  await expect(target.locator('xpath=..')).toHaveJSProperty('tagName','BODY')
  await page.getByRole('button',{name:'Открыть нижний'}).click()
  await expect(page.getByRole('dialog',{name:'Нижний'}).locator('[data-notification-target]')).toHaveCount(1)
  await page.getByRole('button',{name:'Открыть верхний'}).click()
  const top=page.getByRole('dialog',{name:'Верхний'})
  await expect(top.locator('[data-notification-target]')).toHaveCount(1)
  await expect(polite).toHaveAttribute('data-identity','stable')
  await top.getByRole('button',{name:'Показать ошибку'}).click()
  await expect(assertive).toHaveText('Ошибка')
  await expect(polite).toHaveText('')
  await expect(assertive).toHaveAttribute('aria-atomic','true')
  const host=top.locator('[data-notification-host]')
  await expect(host).toBeInViewport()
  await top.getByRole('button',{name:'Закрыть верхний'}).scrollIntoViewIfNeeded()
  await expect(host).toBeInViewport()
  // Scroll-to-end places the last control before the sticky notice (not beneath it).
  await top.evaluate(e=>e.scrollTop=e.scrollHeight)
  const control=await top.getByRole('button',{name:'Закрыть верхний'}).boundingBox()
  const snackbar=await host.boundingBox()
  expect(control!.y+control!.height).toBeLessThanOrEqual(snackbar!.y+1)
  await top.getByRole('button',{name:'Закрыть верхний'}).click()
  const bottom=page.getByRole('dialog',{name:'Нижний'})
  await expect(bottom.locator('[data-notification-target]')).toHaveCount(1)
  await expect(assertive).toHaveText('Ошибка')
  await bottom.getByRole('button',{name:'Закрыть нижний'}).click()
  await expect(target.locator('xpath=..')).toHaveJSProperty('tagName','BODY')
  await expect(assertive).toHaveText('Ошибка')
  await page.getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(assertive).toHaveText('')
  await expect(polite).toHaveAttribute('data-identity','stable')
})

test('Field retains exact accessible label and error association, visible error border and focus',async({page})=>{
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  const input=page.getByRole('textbox',{name:'Точное поле',exact:true})
  await expect(input).toHaveAttribute('aria-invalid','true')
  await expect(input).toHaveAccessibleDescription('Подсказка Проверьте значение')
  await input.focus()
  const visual=await input.evaluate(e=>({border:getComputedStyle(e).borderColor,outline:getComputedStyle(e).outlineWidth,offset:getComputedStyle(e).outlineOffset,color:getComputedStyle(e).outlineColor,shadow:getComputedStyle(e).boxShadow}))
  expect(visual.border).toBe('rgb(186, 26, 26)')
  expect(visual.outline).toBe('3px')
  expect(visual.offset).toBe('-3px')
  expect(visual.color).toBe(visual.border)
  expect(visual.shadow).toBe('none')
})
