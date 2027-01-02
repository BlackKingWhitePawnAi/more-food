import {expect,test} from '@playwright/test'
import {holdIngredientWrite} from './idb-write-lock'

test.use({timezoneId:'UTC'})

test('section skeleton follows actual reads; stale routes and filter updates never reanimate, reduced motion is immediate',async({page,isMobile})=>{
  test.setTimeout(90_000)
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await page.emulateMedia({reducedMotion:'no-preference',colorScheme:isMobile?'dark':'light'})
  await page.addInitScript(mode=>{
    localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'}))
    localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
    const history:{section:string;delay:number}[]=[]
    Object.assign(window,{testSectionAnimations:history})
    const original=Element.prototype.animate
    Element.prototype.animate=function(frames,options){
      if(Array.isArray(frames)&&frames[0]?.transform==='translateY(var(--motion-section-offset))'){
        const section=this.closest('[data-section]')?.getAttribute('data-section')??''
        history.push({section,delay:typeof options==='object'?options.delay??0:0})
      }
      return original.call(this,frames,options)
    }
  },isMobile?'dark':'light')
  await page.goto('./')
  await expect(page.locator('[data-section="meal-plan"] [data-section-content]')).toBeVisible()
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const catalogue=page.locator('[data-section="products"]')
  const skeleton=catalogue.getByTestId('section-data-skeleton')
  const animations=()=>page.evaluate(()=>(window as unknown as {testSectionAnimations:{section:string;delay:number}[]}).testSectionAnimations)
  const release=await holdIngredientWrite(page)
  try{
    // Actual overlapping transaction: the catalogue cannot obtain a usable
    // ingredient snapshot, but the urgent navigation state is already selected.
    await nav.getByRole('button',{name:'Продукты',exact:true}).focus()
    await page.keyboard.press('Enter')
    await expect(nav.getByRole('button',{name:'Продукты',exact:true})).toHaveAttribute('aria-current','page')
    await expect(skeleton).toBeVisible()
    await expect(skeleton).toHaveAttribute('role','status')
    await expect(skeleton.locator('[aria-hidden="true"]')).toBeVisible()
    await expect(skeleton.getByRole('button')).toHaveCount(0)
    await expect(catalogue.locator('[data-section-content]')).toBeHidden()
    expect(await skeleton.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
    expect((await animations()).filter(a=>a.section==='products')).toHaveLength(0)
    // Leave before data resolves; late responses must not reveal or animate a
    // hidden destination, and the active rail remains usable during loading.
    await nav.getByRole('button',{name:'Рацион',exact:true}).click()
    await expect(catalogue).toBeHidden()
  }finally{await release()}
  await expect(catalogue.locator('[data-section-content]')).toHaveAttribute('data-section-ready','true')
  expect((await animations()).filter(a=>a.section==='products')).toHaveLength(0)
  await nav.getByRole('button',{name:'Продукты',exact:true}).click()
  await expect(catalogue.locator('[data-section-content]')).toBeVisible()
  await expect(skeleton).toBeHidden()
  await expect.poll(async()=>(await animations()).filter(a=>a.section==='products').length).toBeGreaterThan(0)
  const entries=(await animations()).filter(a=>a.section==='products')
  expect(entries.length).toBeLessThanOrEqual(5)
  expect(entries.map(a=>a.delay)).toEqual(entries.map((_,i)=>i*24))
  const input=catalogue.getByTestId('catalogue.list.search')
  await input.fill('рис')
  await input.fill('')
  await expect(catalogue.locator('[data-section-content]')).toHaveAttribute('data-section-ready','true')
  expect((await animations()).filter(a=>a.section==='products')).toEqual(entries)
  await page.emulateMedia({reducedMotion:'reduce'})
  await nav.getByRole('button',{name:'Рацион',exact:true}).click()
  await expect(page.locator('[data-section="meal-plan"] [data-section-content]')).toBeVisible()
  await nav.getByRole('button',{name:'Продукты',exact:true}).click()
  await expect(catalogue.locator('[data-section-content]')).toBeVisible()
  expect((await animations()).filter(a=>a.section==='products')).toEqual(entries)
  await expect(catalogue).toHaveCSS('animation-name','none')
})
