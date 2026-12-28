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
  await scanner.getByText('Ввести штрихкод вручную',{exact:true}).click()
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
  const photo=scanner.locator('input[type=file]')
  await photo.setInputFiles(image('plain-qr.png'))
  await expect(scanner.getByTestId('scanner-error')).toContainText('Код на фото не поддерживается')
  await expect(result).toHaveCount(0)
  await photo.setInputFiles(image('ean13.png'))
  await expect(result).toContainText('GTIN: 4006381333931')
  await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(/товар не найден/i)
  expect(off).toHaveLength(1)
})
