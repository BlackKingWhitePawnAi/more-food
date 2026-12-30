import {expect,test} from '@playwright/test'
test('smart scanner rotates four distinct capability words without layout jump and supports reduced motion',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./')
 await page.setViewportSize({width:320,height:760})
 await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('button',{name:'Открыть сканер'}).click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
 await expect(scanner).toBeVisible()
 const track=scanner.getByTestId('scanner-capability-track'),window=scanner.getByTestId('scanner-capability-window')
 await expect(track.locator('[data-capability]')).toHaveText(['Чеки','Еду','Штрих-код','QR-код','Чеки'])
 const colors=await track.locator('[data-capability]:not([data-repeat])').evaluateAll(words=>words.map(word=>getComputedStyle(word).color))
 expect(new Set(colors).size).toBe(4)
 const frames=await track.evaluate(el=>{
  const animation=el.getAnimations()[0]!
  animation.pause()
  const duration=Number(animation.effect!.getTiming().duration)
  const viewport=el.parentElement!.getBoundingClientRect(),children=Array.from(el.children)
  return [0,.25,.5,.75,.99999,1].map((fraction,index)=>{animation.currentTime=duration*fraction
    const position=children[index===5?0:index]!.getBoundingClientRect()
    return {offset:position.top-viewport.top,height:el.parentElement!.getBoundingClientRect().height,width:position.width,windowWidth:viewport.width}
  })
 })
 for(const frame of frames){expect(Math.abs(frame.offset)).toBeLessThanOrEqual(2);expect(frame.height).toBe(frames[0]!.height);expect(frame.width).toBeLessThanOrEqual(frame.windowWidth+1)}
 await expect(scanner.getByRole('button',{name:'Приватность сканера — пояснение',exact:true})).toBeVisible()
 await scanner.getByRole('button',{name:'Приватность сканера — пояснение',exact:true}).click()
 await expect(scanner.getByText('В Open Food Facts отправляем только штрихкод, если товара нет. Фото и маркировка не передаются.',{exact:true})).toBeVisible()
 await page.keyboard.press('Escape')
 await expect(scanner).toBeVisible()
 await expect(scanner.getByRole('note',{name:'Приватность сканера — пояснение'})).toBeHidden()
 await page.emulateMedia({reducedMotion:'reduce'})
 await expect(track.locator('[data-repeat]')).toBeHidden()
 expect(await track.evaluate(el=>el.getAnimations().length)).toBe(0)
 await expect(window).toBeVisible()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})
