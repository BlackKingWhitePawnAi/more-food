import {expect,test} from '@playwright/test'

test('catalogue toolbar fits the narrow viewport at the first frame of navigation',async({page,isMobile})=>{
 test.skip(!isMobile,'Checks the actual mobile viewport during navigation')
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.setViewportSize({width:320,height:800})
 await page.goto('./')
 await page.evaluate(()=>document.documentElement.style.fontSize='200%')
 // Hold the actual forward animation at its initial frame. A settled
 // screen alone misses the overflow that can widen the mobile viewport.
 await page.addStyleTag({content:'[data-section-motion="forward"]{animation-play-state:paused!important}'})
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await expect(page.getByTestId('catalogue-header')).toBeVisible()
 const geometry=await page.evaluate(()=>{
  const transition=document.querySelector('[data-section-motion="forward"]:not([hidden])')
  return {transform:transition?getComputedStyle(transition).transform:null,scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,inner:innerWidth,viewport:visualViewport?.width}
 })
 expect(geometry.transform).not.toBeNull();expect(geometry.transform).not.toBe('none')
 expect(geometry.scroll).toBeLessThanOrEqual(geometry.client+1)
 expect(geometry.inner).toBe(320);expect(geometry.viewport).toBeLessThanOrEqual(321)
})
