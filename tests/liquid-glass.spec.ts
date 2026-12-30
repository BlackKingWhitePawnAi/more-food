import {expect,test,type Locator} from '@playwright/test'
import {catalogueCreateTrigger} from './catalogue-header-helper'
import {openIngredient} from './search-select-helper'

// Sample actual computed foreground and translucent panel paint (rather than
// assuming a token is applied). Uniform black and white are extrema even
// after the backdrop filter; compositing is in sRGB.
async function worstContrast(control:Locator,surface:Locator){
 const color=await control.evaluate(element=>getComputedStyle(element).color)
 return surface.evaluate((element,foreground)=>{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1
  const ctx=canvas.getContext('2d')!
  const rgba=(css:string)=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=css;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data]}
  const lum=(rgb:number[])=>rgb.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i]!,0)
  const bg=rgba(getComputedStyle(element).backgroundColor),fg=rgba(foreground),alpha=bg[3]!/255
  return {alpha,ratio:Math.min(...[0,255].map(back=>{
    const a=lum(bg.slice(0,3).map(v=>v*alpha+back*(1-alpha))),b=lum(fg)
    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
  }))}
 },color)
}

async function paint(surface:Locator,pseudo?:string){
 return surface.evaluate((element,part)=>{
  const css=getComputedStyle(element,part)
  return {blur:css.getPropertyValue('backdrop-filter')||css.getPropertyValue('-webkit-backdrop-filter'),background:css.backgroundColor}
 },pseudo)
}

for(const theme of ['light','dark'] as const)test('floating surfaces share glass without blocking navigation or nested dialogs: '+theme,async({page})=>{
 test.setTimeout(90000)
 await page.addInitScript(mode=>{
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
 },theme)
 await page.goto('./')
 await page.setViewportSize({width:320,height:760})
 await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 const trigger=catalogueCreateTrigger(page)
 await expect(trigger).toBeEnabled()
 await trigger.click()
 const menu=page.getByRole('menu',{name:'Добавить',exact:true})
 await expect(menu).toBeVisible()
 const supported=await page.evaluate(()=>CSS.supports('backdrop-filter','blur(1px)')||CSS.supports('-webkit-backdrop-filter','blur(1px)'))
 if(supported)expect((await paint(menu)).blur).toContain('blur(')
 expect((await paint(menu,'::backdrop')).background).toMatch(/rgba\(0,\s*0,\s*0,\s*0\)|transparent/)
 const ratios=await menu.evaluate(element=>{
  const root=getComputedStyle(document.documentElement)
  const rgb=(name:string)=>{const value=root.getPropertyValue(name).trim();return [1,3,5].map(i=>parseInt(value.slice(i,i+2),16))}
  const lum=(values:number[])=>values.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i]!,0)
  const opacity=parseFloat(getComputedStyle(element).getPropertyValue('--glass-popup-opacity'))/100
  return ['--surface','--surface-container'].flatMap(base=>[0,255].flatMap(back=>['--on-surface','--on-surface-variant','--error','--primary','--glass-primary-text'].map(role=>{
    const a=lum(rgb(base).map(v=>v*opacity+back*(1-opacity))),b=lum(rgb(role))
    return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
  })))
 })
 expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5)
 await menu.getByRole('menuitem',{name:'Добавить товар',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(dialog).toBeVisible()
 // Native modal glass blurs the backdrop, not the panel, so fixed Notify and
 // keyboard positioning continue to use the viewport, rather than the dialog.
 expect((await paint(dialog)).blur).not.toContain('blur(')
 if(supported)expect((await paint(dialog,'::backdrop')).blur).toContain('blur(')
 const field=await openIngredient(dialog,'Ингредиент')
 const options=page.locator('[popover]:popover-open').filter({has:page.getByRole('listbox')})
 await expect(options).toBeVisible()
 if(supported)expect((await paint(options)).blur).toContain('blur(')
 await field.press('Escape')
 await expect(options).toHaveCount(0)
 await expect(dialog).toBeVisible()
 // The dialog title is painted directly on glass. Its Cancel button has
 // its own opaque secondary paint and must not be compared to the panel.
 const heading=dialog.getByRole('heading',{name:'Новый товар',exact:true})
 const headingContrast=await worstContrast(heading,dialog)
 expect(headingContrast.ratio).toBeGreaterThanOrEqual(4.5)
 if(supported)expect(headingContrast.alpha).toBeLessThan(1)
 await dialog.getByLabel('Название',{exact:true}).fill('Синтетический черновик')
 await dialog.getByRole('button',{name:'Отмена',exact:true}).click()
 const question=page.getByRole('dialog',{name:'Закрыть без сохранения?',exact:true})
 await expect(question).toBeVisible()
 if(supported)expect((await paint(question,'::backdrop')).blur).toContain('blur(')
 await page.emulateMedia({forcedColors:'active'})
 expect((await paint(question,'::backdrop')).blur).not.toContain('blur(')
 await question.getByRole('button',{name:'Не сохранять',exact:true}).click()
 await expect(question).toHaveCount(0)
 await expect(dialog).toHaveCount(0)
 await expect(trigger).toBeFocused()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)

 // Real map sheet, semantic link, and InfoBadgePopover (role=note). No
 // provider or camera data is fetched; camera denial exercises the same
 // exempt native scanner dialog.
 await page.emulateMedia({forcedColors:'none'})
 await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 const sheet=page.getByTestId('map-bottom-sheet')
 await expect(sheet).toBeVisible()
 const help=sheet.getByRole('button',{name:'Приватность карты и поиск — пояснение'})
 const note=sheet.getByRole('note',{name:'Приватность карты и поиск — пояснение'})
 await help.focus()
 await help.press('Enter')
 await expect(note).toBeVisible()
 await expect(help).toHaveAttribute('aria-expanded','true')
 if(supported)expect((await paint(note)).blur).toContain('blur(')
 await note.focus()
 await note.press('Escape')
 await expect(note).not.toBeVisible()
 await expect(help).toHaveAttribute('aria-expanded','false')
 await expect(help).toBeFocused()
 const expand=sheet.getByRole('button',{name:'Развернуть панель'})
 if(await expand.isVisible())await expand.click()
 const mapLink=sheet.getByRole('link',{name:'Условия и приватность Private.coffee'})
 await expect(mapLink).toBeVisible()
 expect((await worstContrast(sheet.getByRole('button',{name:'Очистить кэш поиска'}),sheet)).ratio).toBeGreaterThanOrEqual(4.5)
 const linkContrast=await worstContrast(mapLink,sheet)
 expect(linkContrast.ratio).toBeGreaterThanOrEqual(4.5)
 if(supported)expect(linkContrast.alpha).toBeLessThan(1)
 const scannerTrigger=page.getByRole('button',{name:'Открыть сканер',exact:true})
 await scannerTrigger.click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
 await expect(scanner).toBeVisible()
 expect(await scanner.evaluate(element=>element.hasAttribute('data-glass-exempt'))).toBe(true)
 expect((await paint(scanner)).blur).not.toContain('blur(')
 expect((await paint(scanner,'::backdrop')).blur).not.toContain('blur(')
 expect((await worstContrast(scanner.getByRole('button',{name:'Закрыть сканер'}),scanner)).alpha).toBe(1)
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await expect(scanner).toHaveCount(0)
 await expect(scannerTrigger).toBeFocused()
})
