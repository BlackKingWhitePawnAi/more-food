import {discardChangedDraft} from './question-helper'
import { chooseIngredient } from './search-select-helper'
import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})

test.use({locale:'ru-RU'})

async function openOcr(page: Page) {
  const nested=new URL(test.info().project.use.baseURL!)
  nested.port=String(Number(nested.port)+1);nested.pathname='/more-food/'
  await page.goto(nested.href)
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Продукты', exact: true }).click()
  const catalogue = page.getByRole('region', {name:'Каталог продуктов'})
  await catalogue.getByRole('button', {name:'Прочитать этикетку по фото',exact:true}).click()
  return page.getByRole('region',{name:'Прочитать этикетку'})
}
async function counts(page:Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve,reject) => {
      const request = indexedDB.open('more-food')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const tables = ['products','photos','stockLots'].filter(name=>db.objectStoreNames.contains(name))
      const results = await Promise.all(tables.map(name=>new Promise<[string,number]>((resolve,reject)=>{
        const request=db.transaction(name,'readonly').objectStore(name).count()
        request.onsuccess=()=>resolve([name,request.result])
        request.onerror=()=>reject(request.error)
      })))
      return Object.fromEntries(results)
    } finally {db.close()}
  })
}

test('local OCR of a synthetic Russian label under Pages base, then explicit product save', async ({page,context}) => {
  test.setTimeout(150000)
  const requests:string[]=[]
  context.on('request',request=>requests.push(request.url()))
  const dialog=await openOcr(page)
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  const baseline=await counts(page)
  // Generated fixture; no real user/brand information, deterministic high contrast.
  const encoded = await page.evaluate(() => {
    const canvas=document.createElement('canvas');canvas.width=1600;canvas.height=860
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='#000';ctx.font='52px Arial, sans-serif'
    const lines=['Наименование: Тестовый продукт','Бренд: Тест','Масса нетто: 500 г','Масса брутто: 520 г','Пищевая ценность на 100 г','Энергия: 350 ккал','Белки: 12,5 г','Жиры: 0 г','Углеводы: 68,4 г','Состав: гречневая крупа']
    lines.forEach((line,i)=>ctx.fillText(line,40,65+i*78))
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  const picker=page.waitForEvent('filechooser')
  await dialog.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
  await (await picker).setFiles({name:'synthetic-label.png',mimeType:'image/png',buffer:Buffer.from(encoded,'base64')})
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await dialog.getByRole('button',{name:'Распознать текст'}).click()
  await expect(dialog.getByRole('textbox',{name:'Нетто',exact:true})).toHaveValue('500',{timeout:120000})
  await expect(dialog.getByLabel('Энергия, ккал')).toHaveValue('350')
  await expect(dialog.getByRole('group',{name:'На что рассчитаны КБЖУ'}).getByRole('radio',{name:'На 100 г',exact:true})).toBeChecked()
  // New Worker on second recognition, with network disabled after local assets
  // have been cached by the active service worker.
  await context.setOffline(true)
  await dialog.getByLabel('Текст лицевой стороны').fill('')
  await dialog.getByRole('button',{name:'Распознать текст'}).click()
  await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue(/500/,{timeout:120000})
  await expect(dialog.getByRole('textbox',{name:'Нетто',exact:true})).toHaveValue('500')
  await context.setOffline(false)
  // Real OCR can recognize printed zero as letter О. Correction is explicit.
  await dialog.getByLabel('Жиры, г').fill('0')
  await dialog.getByLabel(/Проверил название/).check()
  await dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  await expect(screen.getByLabel('Размер упаковки')).toHaveValue('500')
  expect(await counts(page)).toEqual(baseline)
  // User confirms mapping and final product save separately.
  await chooseIngredient(screen,'Ингредиент','Гречневая крупа сухая')
  await screen.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Тест · Тестовый продукт',{exact:true})).toBeVisible()
  expect(await counts(page)).toEqual({...baseline,products:baseline['products']!+1,photos:baseline['photos']!+1})
  expect(requests.some(url=>url.includes('/more-food/ocr/lang/rus.traineddata.gz'))).toBeTruthy()
  expect(requests.filter(url=>url.includes('/ocr/lang/')).every(url=>url.includes('/rus.traineddata.gz'))).toBeTruthy()
  expect(requests.every(url=>url.startsWith(new URL(page.url()).origin+'/')||url.startsWith('blob:'))).toBeTruthy()
})

test('manual label review works without OCR or automatic writes',async ({page,context})=>{
  const requests:string[]=[]
  context.on('request',request=>requests.push(request.url()))
  const dialog=await openOcr(page)
  const baseline=await counts(page)
  await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Мой продукт\nМасса нетто: 250 г')
  await dialog.getByLabel('Текст оборотной стороны').fill('Пищевая ценность на 100 г\nБелки: 10,5 г\nЖиры: 0 г')
  await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  await expect(dialog.getByLabel('Название товара')).toHaveValue('Мой продукт')
  await expect(dialog.getByLabel('Белки, г')).toHaveValue('10.5')
  await expect(dialog.getByLabel('Жиры, г')).toHaveValue('0')
  await expect(dialog.getByLabel('Углеводы, г')).toHaveValue('')
  await dialog.getByLabel(/Проверил название/).check()
  await dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  expect(await counts(page)).toEqual(baseline)
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  expect(await counts(page)).toEqual(baseline)
  expect(requests.some(url=>url.includes('/ocr/')&&!url.includes('/ocr/licenses/'))).toBeFalsy()
})

test('one upload/camera block per side replaces, reselects and removes images without saving',async({page,context,isMobile},testInfo)=>{
  const requests:string[]=[]
  context.on('request',r=>requests.push(r.url()))
  await page.addInitScript(()=>{
    const state=window as Window & {photoRevoke?:string[];mediaCalls?:number}
    state.photoRevoke=[];state.mediaCalls=0
    const original=URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL=url=>{state.photoRevoke?.push(url);original(url)}
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>{state.mediaCalls!++;return Promise.reject(new Error('Unexpected camera stream'))}})
  })
  if(isMobile)await page.setViewportSize({width:320,height:850})
  const dialog=await openOcr(page)
  if(isMobile)await page.addStyleTag({content:'html {font-size:200%}'})
  const baseline=await counts(page)
  const front=dialog.getByRole('group',{name:'Лицевая сторона'})
  const back=dialog.getByRole('group',{name:'Оборотная сторона'})
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32
    canvas.getContext('2d')!.fillRect(0,0,32,32)
    return canvas.toDataURL().split(',')[1]!
  })
  const file={name:'длинное-название-фото-'+('упаковка'.repeat(15))+'.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')}
  const pick=async(group:typeof front,button:string,photo:typeof file|[])=>{
    const chooserEvent=page.waitForEvent('filechooser')
    await group.getByRole('button',{name:button,exact:true}).click()
    const chooser=await chooserEvent
    expect(await chooser.element().getAttribute('capture')).toBe(button==='Снять фото'?'environment':null)
    expect(await chooser.element().getAttribute('accept')).toBe('image/jpeg,image/png,image/webp')
    await chooser.setFiles(photo)
    if(!Array.isArray(photo))await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  }
  await expect(front.getByText('Фото не выбрано',{exact:true})).toBeVisible()
  await expect(back.getByText('Фото не выбрано',{exact:true})).toBeVisible()
  await pick(front,'Выбрать файл',file)
  await pick(back,'Снять фото',{...file,name:'оборот.png'})
  await expect(front.getByText('Выбрано: '+file.name,{exact:true})).toBeVisible()
  await expect(back.getByText('Выбрано: оборот.png',{exact:true})).toBeVisible()
  const oldUrl=await front.getByRole('img').getAttribute('src')
  const backUrl=await back.getByRole('img').getAttribute('src')
  expect(oldUrl).toMatch(/^blob:/)
  expect(backUrl).toMatch(/^blob:/)
  await expect(front.getByRole('img')).toHaveCount(1)
  await expect(back.getByRole('img')).toHaveCount(1)
  // Cancel either native picker: no new selection means no source invalidation.
  await pick(front,'Снять фото',[])
  await expect(front.getByRole('img')).toHaveAttribute('src',oldUrl!)
  await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Тест\nМасса нетто: 100 г')
  await dialog.getByLabel('Текст оборотной стороны').fill('Пищевая ценность на 100 г\nБелки: 10 г')
  await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  await front.getByRole('button',{name:'Повернуть 90°'}).click()
  await expect(front.getByRole('img')).toHaveAttribute('style','transform: rotate(90deg);')
  await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue(/Наименование: Тест/)
  await expect(dialog.getByLabel('Текст оборотной стороны')).toHaveValue(/Белки: 10 г/)
  // The input was reset after selection: selecting the identical file again
  // works and resets its transform. The other side stays untouched.
  await pick(front,'Выбрать файл',file)
  const replace=page.getByRole('dialog',{name:'Заменить кадр?',exact:true})
  await expect(replace.getByRole('button',{name:'Оставить прежний'})).toBeFocused()
  await replace.getByRole('button',{name:'Оставить прежний'}).click()
  await expect(front.getByRole('img')).toHaveAttribute('src',oldUrl!)
  await expect(front.getByRole('img')).toHaveAttribute('style','transform: rotate(90deg);')
  await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue(/Наименование: Тест/)
  expect(await page.evaluate(url=>(window as Window & {photoRevoke?:string[]}).photoRevoke?.includes(url!),oldUrl)).toBe(false)
  await pick(front,'Выбрать файл',file)
  await replace.getByRole('button',{name:'Заменить фото',exact:true}).click()
  await expect(front.getByRole('img')).toHaveAttribute('style','transform: rotate(0deg);')
  const newUrl=await front.getByRole('img').getAttribute('src')
  expect(newUrl).not.toBe(oldUrl)
  await expect.poll(()=>page.evaluate(url=>(window as Window & {photoRevoke?:string[]}).photoRevoke?.includes(url!),oldUrl)).toBe(true)
  await expect(back.getByRole('img')).toHaveAttribute('src',backUrl!)
  await pick(front,'Выбрать файл',{name:'not-photo.txt',mimeType:'text/plain',buffer:Buffer.from('invalid')})
  await expect(dialog.getByTestId('ocr-error')).toContainText('Выберите непустое фото')
  await expect(front.getByRole('img')).toHaveAttribute('src',newUrl!)
  await expect(front.getByText('Выбрано: '+file.name,{exact:true})).toBeVisible()
  for(const group of [front,back]){
    const metrics=await group.evaluate(el=>{
      const buttons=Array.from(el.querySelectorAll('button')).map(b=>b.getBoundingClientRect())
      return {width:el.clientWidth,scroll:el.scrollWidth,targets:buttons.every(b=>b.height>=48&&b.width>=48),viewport:window.innerWidth,document:document.documentElement.scrollWidth}
    })
    expect(metrics.targets).toBe(true)
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.width+1)
    expect(metrics.document).toBeLessThanOrEqual(metrics.viewport+1)
  }
  await front.scrollIntoViewIfNeeded()
  await front.screenshot({path:testInfo.outputPath('photo-picker-selected.png')})
  await back.getByRole('button',{name:'Убрать кадр'}).click()
  const remove=page.getByRole('dialog',{name:'Убрать кадр?',exact:true})
  await expect(remove.getByRole('button',{name:'Оставить фото'})).toBeFocused()
  await remove.getByRole('button',{name:'Оставить фото'}).click()
  await expect(back.getByRole('img')).toHaveAttribute('src',backUrl!)
  await expect(dialog.getByLabel('Текст оборотной стороны')).toHaveValue(/Белки: 10 г/)
  await expect(dialog.getByLabel('Белки, г')).toHaveValue('10')
  expect(await page.evaluate(url=>(window as Window & {photoRevoke?:string[]}).photoRevoke?.includes(url!),backUrl)).toBe(false)
  await back.getByRole('button',{name:'Убрать кадр'}).click()
  await remove.getByRole('button',{name:'Убрать фото',exact:true}).click()
  await expect(back.getByText('Фото не выбрано',{exact:true})).toBeVisible()
  await expect(back.getByRole('img')).toHaveCount(0)
  await expect(dialog.getByLabel('Текст оборотной стороны')).toHaveValue(/Белки: 10 г/)
  await expect(dialog.getByLabel('Белки, г')).toHaveValue('')
  await expect.poll(()=>page.evaluate(url=>(window as Window & {photoRevoke?:string[]}).photoRevoke?.includes(url!),backUrl)).toBe(true)
  expect(await counts(page)).toEqual(baseline)
  await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  await expect(dialog).toHaveCount(0)
  await expect.poll(()=>page.evaluate(url=>(window as Window & {photoRevoke?:string[]}).photoRevoke?.includes(url!),newUrl)).toBe(true)
  expect(await counts(page)).toEqual(baseline)
  expect(await page.evaluate(()=>(window as Window & {mediaCalls?:number}).mediaCalls)).toBe(0)
  expect(requests.every(url=>url.startsWith(new URL(page.url()).origin+'/')||url.startsWith('blob:'))).toBe(true)
})

test.describe('recognition progress fixture',()=>{
  test.use({serviceWorkers:'block'})
  test('real callback values set accessible progress while startup has no fake percent; cancel clears it',async({page,isMobile},testInfo)=>{
    await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({
      contentType:'text/javascript',headers:{'cache-control':'no-store'},
      body: "self.onmessage=()=>self.postMessage({kind:'progress',status:'loading language traineddata',progress:.95,imageIndex:0,imageCount:2})"
    }))
    if(isMobile)await page.setViewportSize({width:320,height:850})
    const dialog=await openOcr(page)
    if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
    const png=await page.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20
      canvas.getContext('2d')!.fillRect(0,0,20,20)
      return canvas.toDataURL().split(',')[1]!
    })
    for(const side of ['Лицевая сторона','Оборотная сторона']){
      const chooserEvent=page.waitForEvent('filechooser')
      await dialog.getByRole('group',{name:side}).getByRole('button',{name:'Выбрать файл'}).click()
      await (await chooserEvent).setFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
      await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
    }
    const workerEvent=page.waitForEvent('worker')
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    const progress=dialog.getByRole('progressbar',{name:'Ход распознавания'})
    await expect(progress).toBeVisible()
    await expect(progress).toHaveJSProperty('position',-1)
    await expect(dialog.getByText('Загружаем данные для распознавания',{exact:true})).toBeVisible()
    await expect(dialog.getByRole('button',{name:'Выбрать файл'}).first()).toBeDisabled()
    const worker=await workerEvent
    const closed=worker.waitForEvent('close')
    await worker.evaluate(()=>self.postMessage({kind:'progress',status:'recognizing text',progress:.4,imageIndex:0,imageCount:2}))
    await expect(progress).toHaveAttribute('value','0.2')
    await expect(dialog.getByText('Распознаём текст · 1 из 2',{exact:true})).toBeVisible()
    await worker.evaluate(()=>self.postMessage({kind:'progress',status:'recognizing text',progress:.2,imageIndex:0,imageCount:2}))
    await worker.evaluate(()=>self.postMessage({kind:'progress',status:'recognizing text',progress:.25,imageIndex:1,imageCount:2}))
    await expect(progress).toHaveAttribute('value','0.625')
    await expect(dialog.getByText('Распознаём текст · 2 из 2',{exact:true})).toBeVisible()
    await expect(dialog.getByText('62%',{exact:true})).toBeVisible()
    await progress.scrollIntoViewIfNeeded()
    await page.screenshot({path:testInfo.outputPath('photo-ocr-progress.png')})
    await dialog.getByRole('button',{name:'Отменить распознавание'}).click()
    await closed
    await expect(progress).toHaveCount(0)
    await expect(dialog.getByTestId('ocr-error')).toContainText('Распознавание отменено')
    await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue('')
    await expect(dialog.getByRole('button',{name:'Выбрать файл'}).first()).toBeEnabled()
    const errorWorkerEvent=page.waitForEvent('worker')
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    const errorWorker=await errorWorkerEvent
    await expect(progress).toBeVisible()
    await errorWorker.evaluate(()=>self.postMessage({kind:'error',message:'Не удалось распознать текст.'}))
    await expect(dialog.getByTestId('ocr-error')).toContainText('Не удалось распознать текст')
    await expect(progress).toHaveCount(0)
    await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled()
  })
})

test('review uses single-choice radios, marks required and conditional fields, and focuses first invalid',async({page,isMobile},testInfo)=>{
  if(isMobile)await page.setViewportSize({width:320,height:850})
  const dialog=await openOcr(page)
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const baseline=await counts(page)
  const confirm=dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'})
  const form=dialog.locator('form')
  const name=form.locator('input[name=name]')
  const net=form.locator('input[name="нетто"]')
  const checked=form.locator('input[name=confirmed]')
  const basis=dialog.getByRole('group',{name:'На что рассчитаны КБЖУ'})
  const serving=form.locator('input[name="размер порции"]')
  await expect(name).toHaveJSProperty('required',true)
  await expect(net).toHaveJSProperty('required',true)
  await expect(checked).toHaveJSProperty('required',true)
  await expect(name).not.toHaveAttribute('aria-invalid','true')
  await expect(basis.getByRole('radio',{name:'Не определена',exact:true})).toBeChecked()
  await confirm.click()
  await expect(name).toHaveAttribute('aria-invalid','true')
  await expect(net).toHaveAttribute('aria-invalid','true')
  await expect(checked).toHaveAttribute('aria-invalid','true')
  await expect(name).toBeFocused()
  await expect(name).toHaveAccessibleDescription('Введите название товара.')
  await expect(page.locator('[data-notification-host]')).toContainText('Введите название товара.')
  expect(await counts(page)).toEqual(baseline)
  await name.fill('Проверка полей')
  await net.fill('100')
  await dialog.getByLabel('Белки, г').fill('12')
  await checked.check()
  await confirm.click()
  await expect(basis).toHaveAttribute('aria-invalid','true')
  await expect(basis.getByRole('radio',{name:'Не определена',exact:true})).toBeFocused()
  const focusedChoice=basis.getByRole('radio',{name:'Не определена',exact:true}).locator('xpath=following-sibling::span[1]')
  const focusedContour=await focusedChoice.evaluate(element=>{
    const paint=getComputedStyle(element)
    return {border:paint.borderTopColor,outline:paint.outlineColor,width:paint.outlineWidth,offset:paint.outlineOffset}
  })
  expect(focusedContour).toEqual({border:'rgb(186, 26, 26)',outline:'rgb(186, 26, 26)',width:'3px',offset:'-3px'})
  await expect(page.locator('[data-live-assertive]')).not.toBeEmpty()
  // Arrow navigation changes one radio at a time, then visible labels allow touch.
  await page.keyboard.press('ArrowRight')
  await expect(basis.getByRole('radio',{name:'На 100 г',exact:true})).toBeChecked()
  await expect(basis.getByRole('radio',{name:'Не определена',exact:true})).not.toBeChecked()
  await basis.getByText('На порцию',{exact:true}).click()
  await expect(basis.getByRole('radio',{name:'На порцию',exact:true})).toBeChecked()
  await expect(serving).toHaveJSProperty('required',true)
  await expect(checked).not.toBeChecked()
  await checked.check()
  await confirm.click()
  await expect(serving).toHaveAttribute('aria-invalid','true')
  await expect(serving).toBeFocused()
  await expect(serving).toHaveAccessibleDescription('Укажите положительный размер порции.')
  expect(await counts(page)).toEqual(baseline)
  await serving.fill('50')
  const units=dialog.getByRole('group',{name:'Единица порции'})
  await units.getByText('мл',{exact:true}).click()
  await expect(units.getByRole('radio',{name:'мл',exact:true})).toBeChecked()
  const netUnits=dialog.getByRole('group',{name:'Единица нетто'})
  await netUnits.getByText('мл',{exact:true}).click()
  await expect(netUnits.getByRole('radio',{name:'мл',exact:true})).toBeChecked()
  const values=await form.evaluate(el=>Object.fromEntries(new FormData(el as HTMLFormElement).entries()))
  expect(values).toMatchObject({basis:'perServing',netUnit:'ml',servingUnit:'ml',primary:'none','размер порции':'50'})
  await expect(checked).not.toBeChecked()
  await confirm.click()
  await expect(checked).toHaveAttribute('aria-invalid','true')
  await expect(checked).toBeFocused()
  await expect(checked).toHaveAccessibleDescription('Подтвердите проверку данных по этикетке.')
  // Marked fields and all radio targets still fit with enlarged text.
  const geometry=await basis.evaluate(el=>({
    width:el.clientWidth,scroll:el.scrollWidth,viewport:window.innerWidth,document:document.documentElement.scrollWidth,
    targets:[...el.querySelectorAll('label')].every(label=>{const box=label.getBoundingClientRect();return box.height>=48&&box.width>=48})
  }))
  expect(geometry.targets).toBe(true)
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1)
  expect(geometry.document).toBeLessThanOrEqual(geometry.viewport+1)
  await basis.scrollIntoViewIfNeeded()
  await basis.screenshot({path:testInfo.outputPath('ocr-choice-group.png')})
  await checked.check()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  expect(await counts(page)).toEqual(baseline)
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  expect(await counts(page)).toEqual(baseline)
})

test('edited raw text never blocks manually reviewed fields or silently reparses them',async({page})=>{
  const dialog=await openOcr(page)
  const baseline=await counts(page)
  await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Старое название\nМасса нетто: 100 г\nПищевая ценность на 100 г\nБелки: 2 г')
  await dialog.getByRole('button',{name:'Извлечь поля из текста'}).click()
  const name=dialog.getByRole('textbox',{name:'Название товара',exact:true})
  const net=dialog.getByRole('textbox',{name:'Нетто',exact:true})
  const protein=dialog.getByLabel('Белки, г')
  const checked=dialog.getByRole('checkbox',{name:/Проверил название/})
  await name.fill('Проверенное вручную')
  await net.fill('250')
  await protein.fill('12.5')
  await checked.check()
  // Source text edits must invalidate the acknowledgement, not the values
  // the user has verified manually in the review section.
  await dialog.getByLabel('Текст лицевой стороны').fill('Другой необработанный текст, не перезаписывать поля')
  await expect(checked).not.toBeChecked()
  await expect(name).toHaveValue('Проверенное вручную')
  await expect(net).toHaveValue('250')
  await expect(protein).toHaveValue('12.5')
  await expect(dialog.getByText('Текст изменён. Проверьте поля вручную',{exact:false})).toBeVisible()
  const confirm=dialog.getByRole('button',{name:'Подтвердить и открыть карточку товара'})
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(checked).toHaveAttribute('aria-invalid','true')
  await expect(checked).toBeFocused()
  await checked.check()
  await confirm.click()
  await expect(dialog).toHaveCount(0)
  const catalogue=page.getByRole('region',{name:'Каталог продуктов'})
  await expect(catalogue.getByRole('textbox',{name:'Название',exact:true})).toHaveValue('Проверенное вручную')
  await expect(catalogue.getByLabel('Размер упаковки')).toHaveValue('250')
  await expect(catalogue.getByLabel('Белки, г',{exact:true})).toHaveValue('12.5')
  expect(await counts(page)).toEqual(baseline)
  await catalogue.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  expect(await counts(page)).toEqual(baseline)
})
