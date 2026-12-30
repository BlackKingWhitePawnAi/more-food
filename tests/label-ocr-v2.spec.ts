import { expect, test, type Locator, type Page, type Worker } from '@playwright/test'

test.use({locale:'ru-RU',serviceWorkers:'block'})

async function openOcr(page:Page) {
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Распознать фото этикетки',exact:true}).click()
  return page.getByRole('region',{name:'Распознавание этикетки'})
}

async function photoFixture(page:Page) {
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=900;canvas.height=440
    const context=canvas.getContext('2d')!
    context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height)
    context.fillStyle='black';context.font='52px Arial'
    context.fillText('Тестовая упаковка',50,110)
    context.fillText('Масса нетто: 500 г',50,255)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  return Buffer.from(png,'base64')
}

async function selectPhoto(page:Page, frame:Locator, name:string, buffer:Buffer, cropPhoto=false) {
  const choosing=page.waitForEvent('filechooser')
  await frame.getByRole('button',{name:'Выбрать файл',exact:true}).click()
  await (await choosing).setFiles({name,mimeType:'image/png',buffer})
  const crop=page.getByRole('dialog',{name:'Обрезать фото'})
  if(cropPhoto){await crop.getByRole('slider',{name:'Слева обрезка, %'}).fill('10');await crop.getByRole('button',{name:'Повернуть результат 90°'}).click()}
  await crop.getByRole('button',{name:cropPhoto?'Применить':'Без обрезки',exact:true}).click()
  await expect(frame.getByRole('img')).toBeVisible()
}

async function counts(page:Page) {
  return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const database=open.result
      const tables=['products','photos','stockLots','stockOperations']
      const transaction=database.transaction(tables,'readonly')
      const requests=tables.map(name=>transaction.objectStore(name).count())
      transaction.oncomplete=()=>{database.close();resolve(requests.map(request=>request.result))}
      transaction.onerror=()=>{database.close();reject(transaction.error)}
    }
  }))
}

test('three frames show conflicting suggestions and preserve manual work through re-extraction and removal',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:850})
  const dialog=await openOcr(page)
  if(isMobile)await page.addStyleTag({content:'html {font-size:200%}'})
  const baseline=await counts(page)
  const photo=await photoFixture(page)
  await dialog.getByRole('button',{name:'Добавить фото',exact:true}).click()
  const front=dialog.getByRole('group',{name:'Лицевая сторона',exact:true})
  const back=dialog.getByRole('group',{name:'Оборотная сторона',exact:true})
  const third=dialog.getByRole('group',{name:'Фото 3',exact:true})
  await selectPhoto(page,front,'front.png',photo)
  await selectPhoto(page,back,'back.png',photo)
  await selectPhoto(page,third,'ingredients.png',photo,true)
  await expect(third.getByRole('img')).toHaveAttribute('style','transform: rotate(90deg);')

  const frontText=dialog.getByRole('textbox',{name:'Текст лицевой стороны',exact:true})
  await frontText.fill('Наименование: Первый вариант\nМасса нетто: 500 г\nБренд: Тестовый бренд')
  await dialog.getByRole('textbox',{name:'Текст оборотной стороны',exact:true}).fill('Наименование: Второй вариант\nМасса нетто: 500 г')
  await dialog.getByRole('textbox',{name:'Текст кадра 3',exact:true}).fill('Состав: вода, овёс')
  const extract=dialog.getByRole('button',{name:'Извлечь поля из текста',exact:true})
  await extract.click()
  const name=dialog.getByRole('textbox',{name:'Название товара',exact:true})
  const brand=dialog.getByRole('textbox',{name:'Бренд',exact:true})
  const composition=dialog.getByRole('textbox',{name:'Состав',exact:true})
  const candidates=dialog.getByLabel('Варианты для поля Название',{exact:true})
  await expect(candidates.getByRole('button',{name:/Первый вариант/})).toBeVisible()
  await expect(candidates.getByRole('button',{name:/Второй вариант/})).toBeVisible()
  await expect(composition).toHaveValue('вода, овёс')
  await expect(brand).toHaveValue('Тестовый бренд')

  await name.fill('Моя ручная правка')
  await brand.fill('')
  await frontText.fill('Наименование: Исправленный первый вариант\nМасса нетто: 500 г\nБренд: Обновлённый бренд')
  await extract.click()
  await expect(name).toHaveValue('Моя ручная правка')
  await expect(brand).toHaveValue('')
  await expect(candidates.getByRole('button',{name:/Исправленный первый вариант/})).toBeVisible()
  await third.getByRole('button',{name:'Убрать кадр',exact:true}).click()
  await page.getByRole('dialog',{name:'Убрать кадр?'}).getByRole('button',{name:'Убрать кадр',exact:true}).click()
  await expect(composition).toHaveValue('')
  await expect(name).toHaveValue('Моя ручная правка')
  await candidates.getByRole('button',{name:/Второй вариант/}).click()
  await expect(name).toHaveValue('Второй вариант')
  if(isMobile)await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(321)
  expect(await counts(page)).toEqual(baseline)
})

async function emitImage(worker:Worker,text:string) {
  await worker.evaluate(value=>{
    const words=value.split('\n').map((line,index)=>{
      const top=20+60*index
      return {id:'word-'+index,text:line,polygon:[{x:40,y:top},{x:280,y:top},{x:280,y:top+30},{x:40,y:top+30}]}
    })
    self.postMessage({kind:'image',image:{
      imageIndex:0,text:value,lines:[],words,elapsedMs:1,initializationMs:1,
      modelVersion:'fixture',engineVersion:'fixture',
    }})
  },text)
}

test('partial OCR results and manual edits survive cancellation, region retry and timeout',async({page})=>{
  // Keep the real browser Worker and UI lifecycle while controlling result order.
  await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({
    contentType:'text/javascript',headers:{'cache-control':'no-store'},
    body:`self.onmessage=({data})=>{
      self.fixtureFrame=data.images[0]
      self.postMessage({kind:'progress',status:'recognizing text',progress:.5,imageIndex:0,imageCount:data.images.length})
    }`,
  }))
  const dialog=await openOcr(page)
  const photo=await photoFixture(page)
  const front=dialog.getByRole('group',{name:'Лицевая сторона',exact:true})
  const back=dialog.getByRole('group',{name:'Оборотная сторона',exact:true})
  await selectPhoto(page,front,'front.png',photo,true)
  await selectPhoto(page,back,'back.png',photo)
  const rawFront=dialog.getByRole('textbox',{name:'Текст лицевой стороны',exact:true})
  const rawBack=dialog.getByRole('textbox',{name:'Текст оборотной стороны',exact:true})
  const name=dialog.getByRole('textbox',{name:'Название товара',exact:true})
  await name.fill('Мой товар')

  const pendingWorker=page.waitForEvent('worker')
  await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
  const firstWorker=await pendingWorker
  const firstClosed=firstWorker.waitForEvent('close')
  await expect(dialog.getByText('Распознаём текст · 1 из 2',{exact:true})).toBeVisible()
  const croppedDimensions=await firstWorker.evaluate(async()=>{
    const frame=(self as unknown as {fixtureFrame:Blob}).fixtureFrame
    const bitmap=await createImageBitmap(frame)
    try{return [bitmap.width,bitmap.height]}finally{bitmap.close()}
  })
  expect(croppedDimensions).toEqual([440,810])
  const firstText='Наименование: Устаревший вариант\nМасса нетто: 500 г'
  await emitImage(firstWorker,firstText)
  await expect(rawFront).toHaveValue(firstText)
  await dialog.getByRole('button',{name:'Отменить распознавание',exact:true}).click()
  await firstClosed
  await expect(rawFront).toHaveValue(firstText)
  await expect(rawBack).toHaveValue('')
  await expect(name).toHaveValue('Мой товар')

  await front.getByRole('button',{name:'Убрать кадр',exact:true}).click()
  await page.getByRole('dialog',{name:'Убрать кадр?'}).getByRole('button',{name:'Убрать кадр',exact:true}).click()
  await expect(rawFront).toHaveValue('')
  await back.getByRole('button',{name:'Повернуть 90°',exact:true}).click()
  await back.getByText('Кадрирование и приближение',{exact:true}).click()
  const crop=back.getByRole('slider',{name:/Слева/})
  await crop.press('ArrowRight')
  await expect(crop).toHaveValue('1')
  const pendingRetry=page.waitForEvent('worker')
  await back.getByRole('button',{name:'Распознать участок',exact:true}).click()
  const secondWorker=await pendingRetry
  await expect(dialog.getByText('Распознаём текст · 1 из 1',{exact:true})).toBeVisible()
  const dimensions=await secondWorker.evaluate(async()=>{
    const frame=(self as unknown as {fixtureFrame:Blob}).fixtureFrame
    const bitmap=await createImageBitmap(frame)
    try {return [bitmap.width,bitmap.height]} finally {bitmap.close()}
  })
  expect(dimensions).toEqual([436,900])
  const nextText='Наименование: Новый вариант\nБренд: Тестовый бренд\nМасса нетто: 650 г'
  await emitImage(secondWorker,nextText)
  await secondWorker.evaluate(value=>self.postMessage({kind:'complete',texts:[value]}),nextText)
  await expect(rawFront).toHaveValue('')
  await expect(rawBack).toHaveValue(nextText)
  await expect(name).toHaveValue('Мой товар')
  await expect(dialog.getByRole('textbox',{name:'Бренд',exact:true})).toHaveValue('Тестовый бренд')
  await expect(dialog.getByRole('textbox',{name:'Нетто',exact:true})).toHaveValue('650')
  await dialog.getByText('Нетто · источник',{exact:true}).click()
  await dialog.getByLabel('Варианты для поля Нетто',{exact:true}).getByRole('button',{name:'Показать на фото',exact:true}).click()
  const overlay=back.locator('[style*="clip-path: polygon"]')
  await expect(overlay).toBeVisible()
  const coordinates=(await overlay.evaluate((element:HTMLElement)=>element.style.clipPath)).match(/[\d.]+/g)!.map(Number)
  expect(coordinates[0]).toBeCloseTo(100*40/436)
  expect(coordinates[1]).toBeCloseTo(100*140/900)

  await page.clock.install()
  const pendingTimeout=page.waitForEvent('worker')
  await back.getByRole('button',{name:'Распознать участок',exact:true}).click()
  const thirdWorker=await pendingTimeout
  const timeoutClosed=thirdWorker.waitForEvent('close')
  await page.clock.fastForward(120_001)
  await timeoutClosed
  await expect(dialog.getByTestId('ocr-error')).toContainText('Время ожидания распознавания истекло')
  await expect(name).toHaveValue('Мой товар')
})

test('label camera recovers after denial, switches actual devices and captures the full video frame',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:850})
  await page.addInitScript(()=>{
    const state:{attempts:Array<string|null>;stopped:string[]}={attempts:[],stopped:[]}
    Object.defineProperty(window,'labelCameraFixture',{value:state})
    Object.defineProperty(window,'ImageCapture',{value:undefined,configurable:true})
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[
      {kind:'videoinput',deviceId:'main',label:'Rear Main 1x'},
      {kind:'videoinput',deviceId:'secondary',label:'Rear Ultra Wide'},
    ]})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async(constraints:MediaStreamConstraints)=>{
      const request=typeof constraints.video==='object'?constraints.video.deviceId:undefined
      const exact=typeof request==='object'&&'exact' in request&&typeof request.exact==='string'?request.exact:null
      state.attempts.push(exact)
      if(state.attempts.length===1)throw new DOMException('Denied','NotAllowedError')
      const device=exact??'main'
      const source=document.createElement('canvas')
      source.width=device==='main'?1920:1600
      source.height=device==='main'?1080:900
      const context=source.getContext('2d')!
      function draw() {
        context.fillStyle='white';context.fillRect(0,0,source.width,source.height)
        context.fillStyle='black';context.font='56px Arial'
        context.fillText('Испытательная этикетка',100,200)
      }
      draw()
      const stream=source.captureStream(10)
      const timer=window.setInterval(draw,90)
      const track=stream.getVideoTracks()[0]!
      const stop=track.stop.bind(track)
      Object.defineProperty(track,'getSettings',{value:()=>({deviceId:device,width:source.width,height:source.height})})
      track.stop=()=>{
        if(track.readyState==='live')state.stopped.push(device)
        clearInterval(timer);stop()
      }
      return stream
    }})
  })
  const dialog=await openOcr(page)
  if(isMobile)await page.addStyleTag({content:'html {font-size:200%}'})
  const baseline=await counts(page)
  const front=dialog.getByRole('group',{name:'Лицевая сторона',exact:true})
  const open=front.getByRole('button',{name:'Открыть камеру',exact:true})
  await open.click()
  await expect(front.getByText(/доступ.+камер|камер.+доступ/i)).toBeVisible()
  await expect(front.getByRole('button',{name:'Снять фото',exact:true})).toBeEnabled()
  await expect(front.getByRole('button',{name:'Выбрать файл',exact:true})).toBeEnabled()
  await front.getByRole('button',{name:'Закрыть камеру',exact:true}).click()
  await open.click()
  const shutter=front.getByRole('button',{name:'Сделать снимок',exact:true})
  await expect(shutter).toBeEnabled()
  const chooser=front.getByRole('combobox',{name:'Камера',exact:true})
  await chooser.selectOption({label:'Rear Ultra Wide'})
  const cameraState=()=>page.evaluate(()=>(window as unknown as {labelCameraFixture:{attempts:Array<string|null>;stopped:string[]}}).labelCameraFixture)
  await expect.poll(async()=>(await cameraState()).attempts).toEqual([null,null,'secondary'])
  await expect.poll(async()=>(await cameraState()).stopped).toEqual(['main'])
  await expect(shutter).toBeEnabled()
  await shutter.click()
  const picture=front.getByRole('img',{name:'Фото: Лицевая сторона',exact:true})
  await expect(picture).toBeVisible()
  await expect.poll(()=>picture.evaluate((image:HTMLImageElement)=>[image.naturalWidth,image.naturalHeight])).toEqual([1600,900])
  await expect.poll(async()=>(await cameraState()).stopped).toEqual(['main','secondary'])
  await open.click()
  await expect(shutter).toBeEnabled()
  const activeRequests=(await cameraState()).attempts.length
  const shell=page.getByRole('dialog',{name:'Распознавание этикетки',exact:true})
  await shell.getByRole('button',{name:'Свернуть',exact:true}).click()
  await expect.poll(async()=>(await cameraState()).stopped.length).toBe(3)
  await page.getByRole('button',{name:'Незавершённые операции: 1'}).click()
  await page.getByRole('region',{name:'Незавершённые операции'}).getByRole('button',{name:'Продолжить',exact:true}).click()
  await expect(picture).toBeVisible()
  await expect(open).toBeVisible()
  expect((await cameraState()).attempts).toHaveLength(activeRequests)
  expect(await counts(page)).toEqual(baseline)
})

test('removing a populated slot and replacing manual OCR text ask before discarding source',async({page,isMobile})=>{
  await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({contentType:'text/javascript',headers:{'cache-control':'no-store'},body:`self.onmessage=({data})=>{self.postMessage({kind:'progress',status:'recognizing text',progress:.5,imageIndex:0,imageCount:data.images.length})}`}))
  if(isMobile)await page.setViewportSize({width:320,height:850})
  const dialog=await openOcr(page),before=await counts(page),photo=await photoFixture(page)
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const front=dialog.getByRole('group',{name:'Лицевая сторона',exact:true})
  await selectPhoto(page,front,'manual.png',photo)
  const raw=dialog.getByLabel('Текст лицевой стороны'),manual='Наименование: Мой текст\nМасса нетто: 500 г'
  await raw.fill(manual);await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  const name=dialog.getByRole('textbox',{name:'Название товара',exact:true}),net=dialog.getByRole('textbox',{name:'Нетто',exact:true})
  await name.fill('Моё проверенное название');await dialog.getByLabel(/Я проверил название/).check()
  await expect(net).toHaveValue('500')
  const url=await front.getByRole('img').getAttribute('src')
  const workerEvent=page.waitForEvent('worker');await front.getByRole('button',{name:'Распознать участок'}).click();const worker=await workerEvent
  const recognized='Наименование: Новый OCR\nМасса нетто: 650 г';await emitImage(worker,recognized);await worker.evaluate(value=>self.postMessage({kind:'complete',texts:[value]}),recognized)
  await expect(raw).toHaveValue(manual);await expect(name).toHaveValue('Моё проверенное название');await expect(net).toHaveValue('500')
  await dialog.getByText('Текст нового распознавания',{exact:true}).click()
  const replace=dialog.getByRole('button',{name:'Заменить ручной текст результатом OCR'}),question=page.getByRole('dialog',{name:'Заменить ручной текст?',exact:true})
  await replace.click();await expect(question.getByRole('button',{name:'Оставить ручной текст'})).toBeFocused();await question.getByRole('button',{name:'Оставить ручной текст'}).click();await expect(replace).toBeFocused();await expect(raw).toHaveValue(manual);await expect(name).toHaveValue('Моё проверенное название');await expect(net).toHaveValue('500');await expect(front.getByRole('img')).toHaveAttribute('src',url!)
  await replace.click();await question.getByRole('button',{name:'Заменить текст',exact:true}).click();await expect(raw).toHaveValue(recognized);await expect(name).toHaveValue('Моё проверенное название');await expect(net).toHaveValue('500')
  await dialog.getByRole('button',{name:'Добавить фото',exact:true}).click();const empty=dialog.getByRole('group',{name:'Фото 3',exact:true});await empty.getByRole('button',{name:'Удалить слот фото'}).click();await expect(empty).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Удалить слот фото?'})).toHaveCount(0)
  await dialog.getByRole('button',{name:'Добавить фото',exact:true}).click();const slot=dialog.getByRole('group',{name:'Фото 4',exact:true}),slotText=dialog.getByLabel('Текст кадра 4');await slotText.fill('Ручной текст без фото');await slot.getByRole('button',{name:'Удалить слот фото'}).click()
  const remove=page.getByRole('dialog',{name:'Удалить слот фото?',exact:true});await expect(remove.getByRole('button',{name:'Оставить слот'})).toBeFocused();await remove.getByRole('button',{name:'Оставить слот'}).click();await expect(slotText).toHaveValue('Ручной текст без фото');await slot.getByRole('button',{name:'Удалить слот фото'}).click();await remove.getByRole('button',{name:'Удалить слот',exact:true}).click();await expect(slot).toHaveCount(0);await expect(slotText).toHaveCount(0)
  expect(await counts(page)).toEqual(before)
})
