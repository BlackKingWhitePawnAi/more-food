import {expect,test,type Page} from '@playwright/test'
test.use({serviceWorkers:'block'})
async function openReceipt(page:Page){
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./')
 await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Закупки',exact:true}).click()
 await page.getByRole('button',{name:'Импорт чека',exact:true}).click()
 return page.getByRole('dialog',{name:'Импорт чека'})
}
const text='Приход\nТестовая крупа;2 кг;100,00;200,00\nВторая крупа;1 кг;100,00;100,00'
test('receipt text input immediately previews candidates, selection stays a draft, remove excess row',async({page})=>{
 const dialog=await openReceipt(page)
 const raw=dialog.getByRole('textbox',{name:'Текст электронного чека'})
 // Dispatch paste intent then the resulting native input value.
 await raw.dispatchEvent('paste')
 await raw.fill(text)
 await expect(dialog.getByRole('button',{name:'Извлечь позиции'})).toHaveCount(0)
 const first=dialog.getByRole('group',{name:'Тестовая крупа',exact:true}),second=dialog.getByRole('group',{name:'Вторая крупа',exact:true})
 await expect(first).toBeVisible()
 await expect(second).toBeVisible()
 await expect(dialog.getByLabel('Цена, ₽',{exact:true})).toHaveCount(0)
 await expect(dialog.getByLabel('Сумма, ₽',{exact:true})).toHaveCount(0)
 const check=first.getByRole('checkbox',{name:'Добавить в покупки'})
 const positions=await check.evaluate(input=>{
  const label=input.closest('label')!,a=input.getBoundingClientRect(),b=label.querySelector('span')!.getBoundingClientRect()
  return {left:a.right<=b.left,vertical:Math.abs((a.top+a.bottom)-(b.top+b.bottom))/2,labelHeight:label.getBoundingClientRect().height}
 })
 expect(positions.left).toBe(true);expect(positions.vertical).toBeLessThanOrEqual(2);expect(positions.labelHeight).toBeGreaterThanOrEqual(48)
 await first.getByRole('button',{name:'Удалить позицию: Тестовая крупа'}).click()
 const question=page.getByRole('dialog',{name:'Удалить позицию чека?',exact:true})
 await expect(question).toBeVisible()
 await question.getByRole('button',{name:'Удалить',exact:true}).click()
 await expect(first).toHaveCount(0)
 await expect(second).toBeVisible()
 await raw.fill(text+'\nТретья крупа;1 кг;100,00;100,00')
 const replace=page.getByRole('dialog',{name:'Заменить позиции чека?'})
 await expect(replace).toBeVisible()
 await replace.getByRole('button',{name:'Оставить прежние'}).click()
 await dialog.getByRole('button',{name:'Вернуть прежний текст'}).click()
 await expect(first).toHaveCount(0)
 await expect(second).toBeVisible()
 const count=await page.evaluate(()=>new Promise<number>((resolve,reject)=>{
   const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
   open.onsuccess=()=>{const db=open.result,tx=db.transaction('stockLots','readonly'),read=tx.objectStore('stockLots').count()
    tx.oncomplete=()=>{db.close();resolve(read.result)};tx.onerror=()=>reject(tx.error)}
 }))
 expect(count).toBe(0)
})
test('receipt OCR worker reports progress, cancellation cannot insert a late result',async({page})=>{
 await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({contentType:'text/javascript',headers:{'cache-control':'no-store'},body:`self.onmessage=({data})=>{self.postMessage({kind:'progress',status:'recognizing text',progress:.5,imageIndex:0,imageCount:data.images.length})}`}))
 const dialog=await openReceipt(page)
 const png=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=900;canvas.height=440
  const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,900,440);ctx.fillStyle='black';ctx.font='52px Arial';ctx.fillText('Тестовый чек',50,110)
  return canvas.toDataURL('image/png').split(',')[1]!
 })
 const choosing=page.waitForEvent('filechooser'),workerEvent=page.waitForEvent('worker')
 await dialog.getByRole('button',{name:'Распознать фото чека'}).click()
 await (await choosing).setFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
 await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
 const worker=await workerEvent,closed=worker.waitForEvent('close')
 const progress=dialog.getByRole('progressbar',{name:'Ход распознавания чека'})
 await expect(progress).toBeVisible()
 await expect(progress).toHaveAttribute('value','0.5')
 await dialog.getByRole('button',{name:'Отменить OCR'}).click()
 await closed
 await expect(progress).toHaveCount(0)
 await expect(dialog.getByRole('textbox',{name:'Текст электронного чека'})).toHaveValue('')
 await expect(dialog.locator('[data-receipt-row]')).toHaveCount(0)
})


test('dark electronic receipt is passed to local OCR with normalized light background',async({page})=>{
 await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({contentType:'text/javascript',headers:{'cache-control':'no-store'},body:`self.onmessage=async({data})=>{const img=await createImageBitmap(data.images[0]);const c=new OffscreenCanvas(img.width,img.height),ctx=c.getContext('2d');ctx.drawImage(img,0,0);self.fixturePixel=Array.from(ctx.getImageData(0,0,1,1).data);self.fixtureWidth=img.width;img.close();self.postMessage({kind:'progress',status:'recognizing text',progress:.5,imageIndex:0,imageCount:data.images.length})}`}))
 const dialog=await openReceipt(page)
 const png=await page.evaluate(()=>{
  const canvas=document.createElement('canvas');canvas.width=800;canvas.height=1000
  const ctx=canvas.getContext('2d')!;ctx.fillStyle='#191919';ctx.fillRect(0,0,800,1000)
  ctx.fillStyle='#bfbfbf';ctx.font='44px Arial'
  for(let i=0;i<12;i++)ctx.fillText(i%2?'2 шт. × 100,00 ₽':'1. Тестовая позиция',40,60+i*76)
  return canvas.toDataURL('image/png').split(',')[1]!
 })
 const choosing=page.waitForEvent('filechooser'),workerEvent=page.waitForEvent('worker')
 await dialog.getByRole('button',{name:'Распознать фото чека'}).click()
 await (await choosing).setFiles({name:'synthetic-dark.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
 const crop=page.getByRole('dialog',{name:'Обрезать фото'})
 await expect(crop.getByRole('img',{name:'Фото для обрезки'})).toBeVisible()
 await crop.getByRole('slider',{name:'Слева обрезка, %'}).fill('10')
 await crop.getByRole('button',{name:'Распознать',exact:true}).click()
 const worker=await workerEvent
 await expect(dialog.getByRole('progressbar',{name:'Ход распознавания чека'})).toHaveAttribute('value','0.5')
 const pixel=await worker.evaluate(()=>Reflect.get(self,'fixturePixel') as number[])
 expect(pixel[0]).toBeGreaterThan(200)
 expect(await worker.evaluate(()=>Reflect.get(self,'fixtureWidth') as number)).toBe(720)
 const closed=worker.waitForEvent('close')
 await dialog.getByRole('button',{name:'Отменить OCR'}).click()
 await closed
 await expect(dialog.getByRole('progressbar',{name:'Ход распознавания чека'})).toHaveCount(0)
})
