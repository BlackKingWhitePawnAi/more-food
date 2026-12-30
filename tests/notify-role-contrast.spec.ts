import {openCatalogueCreate} from './catalogue-header-helper'
import {expect,test,type Locator} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import {presentBarcode} from './barcode-camera-helper'

async function contrast(close:Locator){
  return close.evaluate(button=>{
    const notice=button.parentElement!
    const surface=getComputedStyle(notice).backgroundColor
    const solid=getComputedStyle(notice).getPropertyValue('--notice-surface').trim()
    const color=getComputedStyle(button.querySelector('svg')??button).color
    const layer=getComputedStyle(button,'::before').backgroundColor
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!
    const pixel=()=>Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
    ctx.fillStyle=color==='rgb(255, 253, 245)'||color==='rgb(255, 218, 214)'?'white':'black';ctx.fillRect(0,0,1,1)
    ctx.fillStyle=surface;ctx.fillRect(0,0,1,1)
    ctx.fillStyle=layer;ctx.fillRect(0,0,1,1)
    const background=pixel()
    ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1)
    const fg=pixel()
    function luminance(c:number[]){const x=c.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*x[0]!+.7152*x[1]!+.0722*x[2]!}
    const a=luminance(background),b=luminance(fg)
    const bounds=button.getBoundingClientRect()
    return {ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),color,surface,solid,layer,width:bounds.width,height:bounds.height,
      pointer:getComputedStyle(button).pointerEvents,outline:getComputedStyle(button).outlineColor,outlineWidth:getComputedStyle(button).outlineWidth}
  })
}

test('inverse and error snackbar close icons use paired on-colors and readable state layers at 320px 200% text',async({page,isMobile},info)=>{
  await page.setViewportSize({width:320,height:900})
  await page.goto('./')
  await page.addStyleTag({content:'html{font-size:200%}'})
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const notice=page.locator('[data-notification-host]:not([hidden])')
  const close=notice.getByRole('button',{name:'Закрыть уведомление'})
  async function check(surface:string,color:string,label:string){
    await expect(close).toBeVisible()
    await close.scrollIntoViewIfNeeded()
    const normal=await contrast(close)
    expect(normal).toMatchObject({solid:surface,color,pointer:'auto'})
    expect(normal.surface).not.toBe(surface)
    expect(normal.width).toBeGreaterThanOrEqual(48);expect(normal.height).toBeGreaterThanOrEqual(48)
    expect(normal.ratio).toBeGreaterThanOrEqual(7)
    await page.keyboard.press('Tab')
    await close.focus()
    await expect(close).toBeFocused()
    const focused=await contrast(close)
    expect(focused.outline).toBe(color)
    expect(focused.outlineWidth).toBe('2px')
    expect(focused.ratio).toBeGreaterThanOrEqual(7)
    if(!isMobile){
      await close.hover()
      const hovered=await contrast(close)
      expect(hovered.ratio).toBeGreaterThanOrEqual(7)
    }
    await notice.screenshot({path:info.outputPath(label+'.png')})
    if(!isMobile){
      const box=await close.boundingBox()
      await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2)
      await page.mouse.down()
      expect((await contrast(close)).ratio).toBeGreaterThanOrEqual(7)
      await page.mouse.up()
    }else await close.tap()
    await expect(notice).toHaveCount(0)
  }
  // Success on the page, then info/error while the scanner modal is open.
  await openCatalogueCreate(page,'ingredient')
  await page.getByRole('textbox',{name:'Название',exact:true}).fill('Проверка контраста уведомления')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(notice).toContainText('Ингредиент сохранён')
  await expect(notice.locator('svg').first()).toHaveCSS('color','rgb(216, 245, 194)')
  await check('#253629','rgb(255, 253, 245)','success-close')
  await presentBarcode(page,'4006381333931')
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  await expect(notice).toContainText('Код распознан')
  await check('#253629','rgb(255, 253, 245)','dark-scanner-close')
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  await expect(notice).toContainText('Камера недоступна')
  await check('#ffdad6','rgb(65, 0, 2)','error-close')
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
})
