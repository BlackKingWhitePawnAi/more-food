import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const image = (file: string) => fileURLToPath(new URL('./fixtures/scanner/'+file,import.meta.url))

test('smart scanner offers photo decoding without alternative entry after camera denial',async({page})=>{
  const off:string[]=[]
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',route=>{off.push(route.request().url());return route.fulfill({status:404,headers:{'access-control-allow-origin':'*'},json:{status:'failure'}})})
  await page.addInitScript(()=>{
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
      value:async()=>{throw new DOMException('Denied','NotAllowedError')},
    })
  })
  await page.goto('./')
  await page.getByRole('button',{name:'Открыть сканер',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  const privacy=scanner.getByRole('button',{name:'Приватность сканера — пояснение',exact:true})
  await privacy.click()
  await expect(scanner.getByText('В Open Food Facts отправляем только штрихкод, если товара нет. Фото и маркировка не передаются.',{exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(scanner).toBeVisible()
  await expect(scanner.getByRole('note',{name:'Приватность сканера — пояснение'})).toBeHidden()
  await expect(privacy).toBeFocused()
  expect(off).toEqual([])
  await expect(scanner.getByText('Другие способы',{exact:true})).toHaveCount(0)
  await expect(scanner.getByRole('textbox',{name:'Штрихкод',exact:true})).toHaveCount(0)
  await expect(scanner.getByRole('button',{name:'Загрузить фото'})).toBeVisible()
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  const photo=scanner.getByTestId('scanner-code-photo-input')
  await photo.setInputFiles(image('plain-qr.png'))
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await expect(scanner.getByTestId('scanner-error')).toContainText('Код на фото не поддерживается')
  await expect(result).toHaveCount(0)
  await photo.setInputFiles(image('ean13.png'))
  const crop=page.getByRole('dialog',{name:'Обрезать фото'})
  await crop.getByRole('slider',{name:'Сверху обрезка, %'}).fill('3')
  await crop.getByRole('button',{name:'Повернуть результат 90°'}).click()
  await crop.getByRole('button',{name:'Повернуть результат 90°'}).click()
  await crop.getByRole('button',{name:'Распознать',exact:true}).click()
  await expect(result).toContainText('GTIN: 4006381333931')
  await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(/товар не найден/i)
  expect(off).toHaveLength(1)
})

test('accepted photo result closes directly with no manual draft question',async({page,isMobile})=>{
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',route=>route.fulfill({status:404,headers:{'access-control-allow-origin':'*'},json:{status:'failure'}}))
  if(isMobile)await page.setViewportSize({width:320,height:780})
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.goto('./');const trigger=page.getByRole('button',{name:'Открыть сканер',exact:true});await trigger.click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const upload=scanner.getByRole('button',{name:'Загрузить фото'})
  await expect(upload).toBeVisible()
  await scanner.getByTestId('scanner-code-photo-input').setInputFiles(image('ean13.png'))
  await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4006381333931')
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(scanner).toHaveCount(0);await expect(trigger).toBeFocused()
  await expect(page.getByRole('dialog',{name:'Закрыть без сохранения?'})).toHaveCount(0)
})

test('closing active scanner stops exactly one stream without manual draft',async({page})=>{
  await page.goto('./')
  await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=240;const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,320,240)
    const state={stops:0};Object.defineProperty(window,'manualCameraState',{value:state})
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>[]})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
      const stream=canvas.captureStream(10),track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track)
      const timer=window.setInterval(()=>ctx.fillRect(0,0,1,1),60)
      track.stop=()=>{if(track.readyState==='live')state.stops++;clearInterval(timer);stop()};return stream
    }})
  })
  const trigger=page.getByRole('button',{name:'Открыть сканер',exact:true});await trigger.click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await expect(scanner.getByText('Другие способы',{exact:true})).toHaveCount(0)
  const read=()=>page.evaluate(()=>(window as Window&{manualCameraState?:{stops:number}}).manualCameraState!.stops)
  expect(await read()).toBe(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click();await expect(scanner).toHaveCount(0);await expect.poll(read).toBe(1)
})
