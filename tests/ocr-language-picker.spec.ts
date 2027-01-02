import {assertRussianOcrUi,useRussianOcrUi} from './ocr-ui-language-helper'
import { expect, test, type Page, type Locator } from '@playwright/test'

const key='more-food:ocr-languages:v1'
async function openOcr(page:Page,nested=false){
  if(nested){const url=new URL(test.info().project.use.baseURL!);url.port=String(Number(url.port)+1);url.pathname='/more-food/';await page.goto(url.href)}
  else await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  return page.getByRole('region',{name:'Распознавание этикетки'})
}
const primary=(dialog:Locator)=>dialog.getByRole('combobox',{name:'Язык текста',exact:true})
const secondary=(dialog:Locator)=>dialog.getByRole('combobox',{name:'Второй язык (необязательно)',exact:true})
async function choose(dialog:Locator,extra:boolean,query:string,option:RegExp){
  await (extra?secondary(dialog):primary(dialog)).click()
  const search=dialog.getByRole('combobox',{name:(extra?'Второй язык (необязательно)':'Язык текста')})
  await search.fill(query)
  await dialog.getByRole('option',{name:option}).click()
}
async function picture(page:Page,dialog:Locator,lines:string[]){
  const bytes=Buffer.from(await page.evaluate(lines=>{
    const canvas=document.createElement('canvas');canvas.width=1450;canvas.height=600
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.fillStyle='#000';ctx.font='bold 74px Arial, sans-serif'
    lines.forEach((line,index)=>ctx.fillText(line,50,115+index*115))
    return canvas.toDataURL('image/png').split(',')[1]!
  },lines),'base64')
  const event=page.waitForEvent('filechooser')
  await dialog.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
  await (await event).setFiles({name:'synthetic-language.png',mimeType:'image/png',buffer:bytes})
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
}

test.describe('language selection and preference',()=>{
  test.use({locale:'uk-UA',serviceWorkers:'block'})
  test('native and Russian search, exact worker model list, optional second and persisted validated choice',async({page,isMobile},testInfo)=>{
    await page.addInitScript(()=>{
      const state=window as Window & {ocrSelections?:string[][]}
      state.ocrSelections=[]
      const original=Worker.prototype.postMessage
      Worker.prototype.postMessage=function(message:unknown,...rest:unknown[]){
        if(message&&typeof message==='object'&&'languages' in message&&Array.isArray(message.languages))state.ocrSelections?.push([...message.languages])
        return Reflect.apply(original,this,[message,...rest])
      }
    })
    await page.route('**/assets/recognition.worker-*.js',route=>route.fulfill({
      contentType:'text/javascript',headers:{'cache-control':'no-store'},
      body:"self.onmessage=()=>self.postMessage({kind:'progress',status:'loading language traineddata',progress:.5,imageIndex:0,imageCount:1})"
    }))
    if(isMobile)await page.setViewportSize({width:320,height:850})
    await useRussianOcrUi(page)
    let dialog=await openOcr(page)
    await assertRussianOcrUi(page,'uk-UA')
    if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
    await expect(primary(dialog)).toHaveValue(/Украинский · українська/)
    await expect(secondary(dialog)).toHaveAttribute('placeholder','Не добавлять')
    expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBeNull()

    await primary(dialog).click()
    const search=dialog.getByRole('combobox',{name:'Язык текста'})
    await search.fill('српски')
    await expect(dialog.getByRole('option',{name:/Сербский \(кириллица\)/})).toBeVisible()
    await search.fill('несуществующий язык')
    await expect(dialog.getByText('Ничего не найдено',{exact:true})).toBeVisible()
    await search.press('Enter')
    await search.press('Escape')
    await expect(primary(dialog)).toHaveValue(/Украинский/)
    await choose(dialog,false,'русский',/^Русский$/)
    await choose(dialog,true,'English',/^Английский · English$/)
    await expect(primary(dialog)).toHaveValue(/Русский/)
    await expect(secondary(dialog)).toHaveValue(/Английский · English/)
    expect(await page.evaluate(key=>localStorage.getItem(key),key)).toBe('{"version":1,"languages":["rus","eng"]}')
    await picture(page,dialog,['TEST'])
    const runAndStop=async(expected:string[])=>{
      const workerEvent=page.waitForEvent('worker')
      await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
      const worker=await workerEvent
      const closed=worker.waitForEvent('close')
      await expect.poll(()=>page.evaluate(()=>(window as Window & {ocrSelections?:string[][]}).ocrSelections?.at(-1))).toEqual(expected)
      await expect(primary(dialog)).toBeDisabled()
      await expect(secondary(dialog)).toBeDisabled()
      await dialog.getByRole('button',{name:'Отменить распознавание'}).click()
      await closed
      await expect(primary(dialog)).toBeEnabled()
      await expect(secondary(dialog)).toBeEnabled()
    }
    await runAndStop(['rus','eng'])
    // Promoting the explicit second language removes the duplicate; there is
    // never a hidden model and selecting one does not auto-add Russian.
    await choose(dialog,false,'английский',/^Английский · English$/)
    await expect(secondary(dialog)).toHaveAttribute('placeholder','Не добавлять')
    await runAndStop(['eng'])
    await choose(dialog,false,'українська',/^Украинский · українська$/)
    await runAndStop(['ukr'])
    const box=await dialog.getByRole('group',{name:'Языки распознавания'}).evaluate(el=>({
      width:el.clientWidth,scroll:el.scrollWidth,doc:document.documentElement.scrollWidth,viewport:window.innerWidth,
      validTargets:Array.from(el.querySelectorAll('button')).every(button=>button.getBoundingClientRect().height>=48)
    }))
    expect(box.scroll).toBeLessThanOrEqual(box.width+1)
    expect(box.doc).toBeLessThanOrEqual(box.viewport+1)
    expect(box.validTargets).toBe(true)
    await dialog.getByRole('group',{name:'Языки распознавания'}).screenshot({path:testInfo.outputPath('selected-languages.png')})
    await page.reload()
    await assertRussianOcrUi(page,'uk-UA')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    dialog=page.getByRole('region',{name:'Распознавание этикетки'})
    await expect(primary(dialog)).toHaveValue(/Украинский · українська/)
    await expect(secondary(dialog)).toHaveAttribute('placeholder','Не добавлять')
    // Malformed or obsolete preferences cannot become model paths.
    await page.evaluate(key=>localStorage.setItem(key,JSON.stringify({version:1,languages:['eng','not-a-real-model']})),key)
    await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
    await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
    await expect(primary(dialog)).toHaveValue(/Украинский · українська/)
    await expect(secondary(dialog)).toHaveAttribute('placeholder','Не добавлять')
  })
})

test.describe('actual selected language recognition',()=>{
  test.use({locale:'ru-RU'})
  test('explicitly selected Ukrainian model works offline after first use, then English without hidden Russian',async({page,context})=>{
    test.setTimeout(180000)
    const requests:string[]=[]
    context.on('request',request=>requests.push(request.url()))
    const dialog=await openOcr(page,true)
    await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
    await expect(primary(dialog)).toHaveValue(/Русский/)
    expect(requests.filter(url=>url.includes('/ocr/lang/'))).toHaveLength(0)
    await choose(dialog,false,'українська',/^Украинский · українська$/)
    await picture(page,dialog,['МОЛОКО','УКРАЇНСЬКЕ','МАСА 500 Г'])
    const raw=dialog.getByLabel('Текст лицевой стороны')
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    const urls=()=>requests.filter(url=>url.includes('/ocr/lang/')).map(url=>new URL(url).pathname)
    const fetched=urls()
    expect(fetched.length).toBeGreaterThan(0)
    expect(new Set(fetched)).toEqual(new Set(['/more-food/ocr/lang/ukr.traineddata.gz']))
    await context.setOffline(true)
    await raw.fill('')
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    expect(urls()).toEqual(fetched)
    await context.setOffline(false)
    await choose(dialog,false,'English',/^Английский · English$/)
    const previous=await raw.inputValue()
    await picture(page,dialog,['MILK PRODUCT','NET WEIGHT 500 G','FAT 3.2 G'])
    const replacement=page.getByRole('dialog',{name:'Заменить кадр?'})
    await replacement.getByRole('button',{name:'Оставить прежний'}).click()
    await expect(raw).toHaveValue(previous)
    expect(urls()).toEqual(fetched)
    await picture(page,dialog,['MILK PRODUCT','NET WEIGHT 500 G','FAT 3.2 G'])
    await replacement.getByRole('button',{name:'Заменить кадр',exact:true}).click()
    await expect(raw).toHaveValue('')
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    await expect(raw).toHaveValue(/MILK PRODUCT/i,{timeout:120000})
    expect(new Set(urls())).toEqual(new Set(['/more-food/ocr/lang/ukr.traineddata.gz','/more-food/ocr/lang/eng.traineddata.gz']))
    expect(requests.every(url=>url.startsWith(new URL(page.url()).origin+'/')||url.startsWith('blob:'))).toBe(true)
  })
})
