import {expect,test,type Locator} from '@playwright/test'
import {catalogueCreateTrigger} from './catalogue-header-helper'
import {openIngredient} from './search-select-helper'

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
  return ['--surface','--surface-container'].flatMap(base=>[0,255].flatMap(back=>['--on-surface','--on-surface-variant','--error'].map(role=>{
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
})
