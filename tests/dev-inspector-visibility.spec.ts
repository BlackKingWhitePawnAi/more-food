import {test,expect,type Page} from '@playwright/test'

async function comparePixels(page:Page,before:Buffer,after:Buffer){
 return page.evaluate(async({a,b})=>{
  async function decode(data:string){
   const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
   const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
   const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height
   const ctx=canvas.getContext('2d')!;ctx.drawImage(image,0,0)
   const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;image.close()
   return {width:canvas.width,height:canvas.height,pixels}
  }
  const x=await decode(a),y=await decode(b)
  if(x.width!==y.width||x.height!==y.height)return {same:0,colors:0}
  let same=0
  const colors=new Set<number>()
  for(let i=0;i<x.pixels.length;i+=4){
   if(Math.abs(x.pixels[i]!-y.pixels[i]!)<=3&&Math.abs(x.pixels[i+1]!-y.pixels[i+1]!)<=3&&Math.abs(x.pixels[i+2]!-y.pixels[i+2]!)<=3)same++
   colors.add((y.pixels[i]!<<16)|(y.pixels[i+1]!<<8)|y.pixels[i+2]!)
  }
  return {same:same/(x.pixels.length/4),colors:colors.size}
 },{a:before.toString('base64'),b:after.toString('base64')})
}
for(const theme of ['light','dark'] as const)test('inspector preserves painted app in '+theme+' theme'+(theme==='dark'?' with reduced transparency':''),async({page})=>{
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:()=>Promise.resolve()}}))
 if(theme==='dark'){const cdp=await page.context().newCDPSession(page);await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-transparency',value:'reduce'}]})}
 await page.goto('./')
 const dashboard=page.getByTestId('day-ration-dashboard')
 await expect(dashboard).toBeVisible()
 if(theme==='dark')expect(await page.evaluate(()=>matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(true)
 await page.getByTestId('tour-settings').filter({visible:true}).click()
 const settings=page.getByTestId('settings.dialog.root')
 const group=settings.getByTestId('settings.theme.choose')
 await group.getByRole('button',{name:theme==='light'?'Светлая':'Тёмная',exact:true}).click()
 await settings.getByTestId('settings.dialog.close').click()
 await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
 // The same nontrivial painted dashboard is sampled before and after.
 const before=await dashboard.screenshot({scale:'css',animations:'disabled'})
 await page.getByTestId('tour-settings').filter({visible:true}).click()
 await settings.getByTestId('settings.inspector.enable').click()
 const bar=page.locator('[data-inspector-toolbar]')
 await expect(bar).toBeVisible()
 await settings.getByTestId('settings.dialog.close').click()
 await bar.getByRole('button',{name:'Переместить панель инспектора'}).click()
 await expect(page.locator('[data-inspector-host]')).toBeVisible()
 const interact=await dashboard.screenshot({scale:'css',animations:'disabled'})
 const interactivePixels=await comparePixels(page,before,interact)
 expect(interactivePixels.colors).toBeGreaterThan(50)
 expect(interactivePixels.same).toBeGreaterThan(.95)
 await bar.getByRole('button',{name:'Инспекция',exact:true}).click()
 const inspected=await dashboard.screenshot({scale:'css',animations:'disabled'})
 const inspectedPixels=await comparePixels(page,before,inspected)
 expect(inspectedPixels.colors).toBeGreaterThan(50)
 expect(inspectedPixels.same).toBeGreaterThan(.7)
 const actual=await bar.evaluate(el=>Array.from(el.querySelectorAll('button')).map(button=>{
  const rect=button.getBoundingClientRect(),v=visualViewport!
  const label=button.querySelector('span span')??button
  const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
  return {width:rect.width,height:rect.height,inside:rect.x>=v.offsetLeft-1&&rect.right<=v.offsetLeft+v.width+1&&rect.y>=v.offsetTop-1&&rect.bottom<=v.offsetTop+v.height+1,hit:button.contains(hit),notClipped:label.scrollWidth<=label.clientWidth+1,styled:getComputedStyle(button,'::before').content!=='none'}
 }))
 expect(actual).toHaveLength(3)
 expect(actual.every(b=>b.width>=48&&b.height>=48&&b.inside&&b.hit&&b.notClipped&&b.styled)).toBe(true)
 await bar.getByRole('button',{name:'Выйти из инспектора',exact:true}).click()
 await expect(page.locator('[data-inspector-host]')).toHaveCount(0)
})
