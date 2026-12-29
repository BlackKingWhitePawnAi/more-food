import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const image = (file: string) => fileURLToPath(new URL('./fixtures/scanner/'+file,import.meta.url))

test('smart scanner offers validated manual input and local photo decoding after camera denial',async({page})=>{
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
  await expect(scanner.getByText('В Open Food Facts отправляем только штрихкод, если товара нет. Фото и маркировка не передаются.',{exact:true})).toBeVisible()
  expect(off).toEqual([])
  await scanner.getByText('Другие способы',{exact:true}).click();await scanner.getByText('Ввести штрихкод вручную',{exact:true}).click()
  const barcode=scanner.getByRole('textbox',{name:'Штрихкод',exact:true})
  await barcode.fill('')
  await scanner.getByRole('button',{name:'Проверить штрихкод',exact:true}).click()
  await expect(barcode).toHaveAttribute('aria-invalid','true')
  await expect(scanner.getByTestId('scanner-error')).toContainText('контрольный')
  await barcode.fill('4006381333932')
  await scanner.getByRole('button',{name:'Проверить штрихкод',exact:true}).click()
  await expect(scanner.getByTestId('scanner-error')).toContainText('контрольный')
  await barcode.fill('04252614')
  await scanner.getByRole('checkbox',{name:'Формат UPC-E',exact:true}).check()
  await scanner.getByRole('button',{name:'Проверить штрихкод',exact:true}).click()
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(result).toContainText('GTIN: 042100005264')
  expect(off).toEqual([]) // manual GTIN still requires explicit lookup
  const photo=scanner.getByTestId('scanner-code-photo-input')
  await photo.setInputFiles(image('plain-qr.png'))
  await expect(scanner.getByTestId('scanner-error')).toContainText('Код на фото не поддерживается')
  await expect(result).toHaveCount(0)
  await photo.setInputFiles(image('ean13.png'))
  await expect(result).toContainText('GTIN: 4006381333931')
  await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(/товар не найден/i)
  expect(off).toHaveLength(1)
})

test('scanner discards only unsubmitted manual text after a Question, accepted code closes directly',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:780})
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.goto('./');const trigger=page.getByRole('button',{name:'Открыть сканер',exact:true});await expect(trigger).toBeEnabled();await trigger.click()
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true}),question=page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  await scanner.getByText('Другие способы',{exact:true}).click();await scanner.getByText('Ввести штрихкод вручную',{exact:true}).click();const barcode=scanner.getByRole('textbox',{name:'Штрихкод',exact:true}),close=scanner.getByRole('button',{name:'Закрыть сканер'})
  await barcode.fill('4006381333');await close.click();await expect(question.getByRole('button',{name:'Продолжить редактирование'})).toBeFocused();await question.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(close).toBeFocused();await expect(barcode).toHaveValue('4006381333')
  // Alternate keyboard and button refusal rapidly; a delayed restoration from
  // the previous question must not steal the next input's focus.
  for(let attempt=0;attempt<5;attempt++){
    await barcode.focus();await expect(barcode).toBeFocused();await page.keyboard.press('Escape');await expect(question).toBeVisible();await page.keyboard.press('Escape');await expect(question).toHaveCount(0);await expect(barcode).toBeFocused();await expect(barcode).toHaveValue('4006381333')
    await close.click();await expect(question.getByRole('button',{name:'Продолжить редактирование'})).toBeFocused();await question.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(close).toBeFocused()
  }
  await barcode.fill('4006381333931');await scanner.getByRole('button',{name:'Проверить штрихкод'}).click();await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4006381333931');await close.click();await expect(scanner).toHaveCount(0);await expect(question).toHaveCount(0)
  await trigger.click();await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна');await scanner.getByText('Другие способы',{exact:true}).click();await scanner.getByText('Ввести штрихкод вручную',{exact:true}).click();await barcode.fill('1234');await close.click();await question.getByRole('button',{name:'Не сохранять'}).click();await expect(scanner).toHaveCount(0);await expect(trigger).toBeFocused();await expect(question).toHaveCount(0)
})

test('declining manual draft discard leaves live camera running; confirmed close stops it',async({page})=>{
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
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true}),question=page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true})
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await scanner.getByText('Другие способы',{exact:true}).click();await scanner.getByText('Ввести штрихкод вручную',{exact:true}).click();const input=scanner.getByRole('textbox',{name:'Штрихкод',exact:true});await input.fill('12345')
  const read=()=>page.evaluate(()=>(window as Window&{manualCameraState?:{stops:number}}).manualCameraState!.stops)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click();await expect(question).toBeVisible();expect(await read()).toBe(0)
  await question.getByRole('button',{name:'Продолжить редактирование'}).click();await expect(input).toHaveValue('12345');await expect(scanner.getByTestId('scanner-reticle')).toBeVisible();expect(await read()).toBe(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click();await question.getByRole('button',{name:'Не сохранять'}).click();await expect(scanner).toHaveCount(0);await expect.poll(read).toBe(1)
})
