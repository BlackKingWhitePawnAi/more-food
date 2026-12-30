import {openCatalogueCreate} from './catalogue-header-helper'
import {discardChangedDraft} from './question-helper'
import {expect,test,type Locator} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import {chooseIngredient,ingredientTrigger} from './search-select-helper'

const green='rgb(45, 122, 64)',red='rgb(186, 26, 26)'
async function appearance(field:Locator){
  return field.evaluate(node=>{
    const css=getComputedStyle(node)
    return {border:css.borderTopColor,borderWidth:css.borderTopWidth,outline:css.outlineColor,
      outlineWidth:css.outlineWidth,outlineStyle:css.outlineStyle,offset:css.outlineOffset,shadow:css.boxShadow,
      width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height}
  })
}
async function contour(field:Locator,color:string,thickness:'2px'|'3px'){
  const paint=await appearance(field)
  expect(paint.border).toBe(color)
  expect(paint.outline).toBe(color)
  expect(paint.outlineWidth).toBe(thickness)
  expect(paint.outlineStyle).toBe('solid')
  expect(paint.offset).toBe('-'+thickness)
  expect(paint.shadow).toBe('none')
  expect(paint.borderWidth).toBe('1px')
  return paint
}

for(const width of [320,390]){
  test('one seamless form contour at '+width+'px, with required marker and focused error',async({page,isMobile},info)=>{
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await openCatalogueCreate(page,'product')
    const dialog=page.getByRole('dialog',{name:'Новый товар'})
    const ingredient=ingredientTrigger(dialog,'Ингредиент')
    const name=dialog.getByRole('textbox',{name:'Название',exact:true})
    const qty=dialog.getByRole('spinbutton',{name:'Размер упаковки',exact:true})
    const mode=dialog.getByRole('combobox',{name:'Режим покупки',exact:true})
    const save=dialog.getByRole('button',{name:'Сохранить',exact:true})
    await expect(dialog.getByRole('heading',{name:'Новый товар'})).toBeFocused()
    if(isMobile)await ingredient.tap();else await ingredient.focus()
    await expect(ingredient).toBeFocused()
    await contour(ingredient,green,'2px')
    await ingredient.press('Escape')
    await expect(name).toHaveAttribute('required','')
    await expect(name.locator('..').locator('.mf-required-mark')).toHaveCount(1)
    await expect(dialog.getByRole('combobox',{name:'Бренд',exact:true}).locator('..').locator('.mf-required-mark')).toHaveCount(0)
    const before=await appearance(name)
    expect(before.shadow).toBe('none')
    expect(before.outlineStyle).toBe('none')
    const focus=async(field:Locator)=>{if(isMobile)await field.tap();else await field.focus();await expect(field).toBeFocused()}
    await focus(name)
    const focused=await contour(name,green,'2px')
    expect(focused.width).toBe(before.width);expect(focused.height).toBe(before.height)
    await name.scrollIntoViewIfNeeded()
    await page.screenshot({path:info.outputPath('normal-focus.png')})
    await save.click()
    await expect(ingredient).toBeFocused()
    await expect(ingredient).toHaveAttribute('aria-invalid','true')
    await contour(ingredient,red,'3px')
    await contour(name,red,'2px')
    await page.getByRole('button',{name:'Закрыть уведомление'}).click()
    await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая','гречка')
    await expect(ingredient).not.toHaveAttribute('aria-invalid','true')
    await save.click()
    await expect(name).toBeFocused()
    await expect(name).toHaveAttribute('aria-invalid','true')
    await contour(name,red,'3px')
    await contour(qty,red,'2px')
    await expect(name).toHaveAccessibleDescription(/название/)
    await page.screenshot({path:info.outputPath('error-focus.png')})
    await name.fill('Проверка контура')
    await expect(name).not.toHaveAttribute('aria-invalid','true')
    await contour(name,green,'2px')
    await page.getByRole('button',{name:'Закрыть уведомление'}).click()
    await mode.focus()
    await contour(mode,green,'2px')
    await page.evaluate(()=>document.documentElement.style.fontSize='200%')
    await focus(name)
    await contour(name,green,'2px')
    await name.scrollIntoViewIfNeeded()
    const geometry=await dialog.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth,doc:document.documentElement.scrollWidth,viewport:innerWidth}))
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.client+1)
    expect(geometry.doc).toBeLessThanOrEqual(geometry.viewport+1)
    await page.screenshot({path:info.outputPath('large-text-focus.png')})
    // Real keyboard focus on the next form field remains visible, and action
    // buttons still use their independent outside keyboard indicator.
    await page.keyboard.press('Tab')
    const brand=dialog.getByRole('combobox',{name:'Бренд',exact:true})
    await expect(brand).toBeFocused()
    await contour(brand,green,'2px')
    const close=dialog.getByRole('button',{name:'Закрыть карточку товара'})
    await close.focus()
    await expect(close).toBeFocused()
    const buttonPaint=await appearance(close)
    expect(buttonPaint.outlineWidth).toBe('2px')
    expect(buttonPaint.offset).toBe('2px')
    await close.click();await discardChangedDraft(page)
    await expect(dialog).toHaveCount(0)
  })
}
