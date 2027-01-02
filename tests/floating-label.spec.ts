import {openCatalogueCreate} from './catalogue-header-helper'
import { expect,test,type Locator,type Page } from '@playwright/test'
import { chooseIngredient } from './search-select-helper'

async function geometry(control:Locator){
  return control.evaluate(el=>{
    const field=el.closest('[data-mf-floating]')!
    const label=field.querySelector('[data-mf-floating-caption]')!
    const b=el.getBoundingClientRect(),c=label.getBoundingClientRect(),f=field.getBoundingClientRect()
    return {center:c.top+c.height/2,captionTop:c.top,captionBottom:c.bottom,top:b.top,bottom:b.bottom,height:b.height,
      left:c.left>=b.left-.5,right:c.right<=b.right+.5,fieldHeight:f.height,
      textFits:label.scrollWidth<=label.clientWidth+1}
  })
}
async function inside(control:Locator){
  await expect(control).toBeVisible()
  await expect.poll(async()=>{const g=await geometry(control);return g.center>g.top+8&&g.center<g.bottom-8&&g.left&&g.right&&g.height>=48&&g.textFits}).toBe(true)
}
async function notched(control:Locator){
  await expect.poll(async()=>{const g=await geometry(control);return g.captionTop<=g.top+2&&g.captionBottom>=g.top-2&&g.captionBottom<=g.top+18&&g.left&&g.right&&g.height>=48&&g.textFits}).toBe(true)
}
async function go(page:Page,name:string){
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
}
for(const fontSize of ['100%','200%']){
  test(`floating native + autocomplete fields in real product form at ${fontSize}`,async({page,isMobile})=>{
    await page.setViewportSize({width:isMobile?320:1024,height:800})
    await page.goto('./');await go(page,'Продукты')
    await page.locator('html').evaluate((el,size)=>{el.style.fontSize=size},fontSize)
    await openCatalogueCreate(page,'product')
    const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
    await dialog.getByRole('heading',{name:'Новый товар'}).click()
    const name=dialog.getByLabel('Название',{exact:true}),ingredient=dialog.getByRole('combobox',{name:'Ингредиент',exact:true})
    await expect(name).toHaveValue('')
    await inside(name);await inside(ingredient)
    const initial=await geometry(name),initialIngredient=await geometry(ingredient)
    await name.focus();await notched(name)
    expect((await geometry(name)).fieldHeight).toBeCloseTo(initial.fieldHeight,1)
    await name.fill('Яблоко тест');await dialog.getByRole('heading',{name:'Новый товар'}).click();await notched(name)
    await name.clear();await dialog.getByRole('heading',{name:'Новый товар'}).click();await inside(name)
    await ingredient.focus();await notched(ingredient)
    expect((await geometry(ingredient)).fieldHeight).toBeCloseTo(initialIngredient.fieldHeight,1)
    await page.keyboard.press('Escape')
    await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
    await dialog.getByRole('heading',{name:'Новый товар'}).click();await notched(ingredient)
    const quantity=dialog.getByLabel('Размер упаковки',{exact:true})
    await quantity.fill('800');await dialog.getByRole('heading',{name:'Новый товар'}).click();await notched(quantity)
    await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
    await expect(name).toHaveAttribute('aria-invalid','true');await notched(name)
    expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  })
}
test('shared Field select empty, value and custom native date notch preserve accessible names',async({page,isMobile})=>{
  await page.setViewportSize({width:isMobile?320:1000,height:800});await page.goto('./')
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const settings=page.getByRole('dialog',{name:'Настройки',exact:true})
  await settings.getByRole('button',{name:'Рассчитать норму',exact:true}).click()
  const calc=page.getByRole('dialog',{name:'Рассчитать дневную норму КБЖУ',exact:true})
  await calc.getByRole('heading',{name:'Рассчитать дневную норму КБЖУ'}).click()
  const sex=calc.getByLabel('Пол для формулы',{exact:true})
  const age=calc.getByLabel('Возраст, лет',{exact:true})
  await expect(sex).toHaveValue('');await inside(sex);await inside(age)
  await sex.selectOption('male');await calc.getByRole('heading',{name:'Рассчитать дневную норму КБЖУ'}).click();await notched(sex)
  await age.fill('35');await calc.getByRole('heading',{name:'Рассчитать дневную норму КБЖУ'}).click();await notched(age)
  await age.clear();await calc.getByRole('heading',{name:'Рассчитать дневную норму КБЖУ'}).click();await inside(age)
  // A native date mask stays explicitly notched rather than overlapping its caption.
  await page.reload();await go(page,'Рацион')
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  const date=page.getByRole('dialog').getByLabel('Дата',{exact:true})
  await notched(date)
})
