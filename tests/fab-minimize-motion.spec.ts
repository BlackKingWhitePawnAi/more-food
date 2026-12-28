import {expect,test} from '@playwright/test'

test('explicit minimize draws a noninteractive surface toward the measured FAB and resumes the unchanged draft',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await page.addInitScript(()=>{
    const animate=HTMLElement.prototype.animate
    HTMLElement.prototype.animate=function(...args){
      const animation=animate.apply(this,args)
      if(this.hasAttribute('data-minimize-motion')){
        const effect=animation.effect as KeyframeEffect
        const fab=document.querySelector('[data-operation-fab-trigger]')!
        const before=this.getBoundingClientRect(),target=fab.getBoundingClientRect()
        animation.pause();animation.currentTime=300
        const after=this.getBoundingClientRect()
        animation.currentTime=0;animation.play()
        Object.assign(window,{minimizeMeasurement:{before:before.toJSON(),after:after.toJSON(),target:target.toJSON(),
          pointer:getComputedStyle(this).pointerEvents,hidden:this.getAttribute('aria-hidden'),inert:this.inert,formCount:this.querySelectorAll('input,button,textarea,dialog').length,duration:effect.getTiming().duration}})
      }
      return animation
    }
  })
  await page.goto('./')
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('button',{name:'Добавить рецепт',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await dialog.getByLabel('Название рецепта').fill('Черновик для проверки анимации')
  const before=await dialog.boundingBox()
  await dialog.getByRole('button',{name:'Свернуть',exact:true}).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  const fab=page.getByRole('button',{name:'Незавершённые операции: 1'})
  await expect(fab).toBeFocused()
  await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as {minimizeMeasurement?:unknown}).minimizeMeasurement))).toBe(true)
  const measurement=await page.evaluate(()=>(window as unknown as {minimizeMeasurement:{
    before:DOMRect;after:DOMRect;target:DOMRect;pointer:string;hidden:string;inert:boolean;formCount:number;duration:number}}).minimizeMeasurement)
  expect(measurement.before.width).toBeCloseTo(before!.width,0)
  expect(measurement.after.x).toBeCloseTo(measurement.target.x,0)
  expect(measurement.after.y).toBeCloseTo(measurement.target.y,0)
  expect(measurement.after.width).toBeCloseTo(measurement.target.width,0)
  expect(measurement.after.height).toBeCloseTo(measurement.target.height,0)
  expect(measurement).toMatchObject({pointer:'none',hidden:'true',inert:true,formCount:0,duration:300})
  await fab.click()
  await page.getByRole('button',{name:'Продолжить',exact:true}).click()
  await expect(dialog.getByLabel('Название рецепта')).toHaveValue('Черновик для проверки анимации')
  await expect(page.locator('[data-minimize-motion]')).toHaveCount(0)
})

test('reduced motion skips the animation without changing draft or destination focus',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await page.getByRole('button',{name:'Добавить рецепт',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await dialog.getByLabel('Название рецепта').fill('Сохранённый черновик')
  await dialog.getByRole('button',{name:'Свернуть',exact:true}).click()
  const fab=page.getByRole('button',{name:'Незавершённые операции: 1'})
  await expect(fab).toBeFocused()
  await expect(page.locator('[data-minimize-motion]')).toHaveCount(0)
  await fab.click()
  await page.getByRole('button',{name:'Продолжить',exact:true}).click()
  await expect(dialog.getByLabel('Название рецепта')).toHaveValue('Сохранённый черновик')
})
