import {readFileSync} from 'node:fs'
import {expect,test,type Locator,type Page} from '@playwright/test'

const original=readFileSync(new URL('../public/licenses/material-icons/settings-outlined-24px.svg',import.meta.url),'utf8')
const path=Array.from(original.matchAll(/<path d="([^"]+)"([^>]*)\/>/g)).find(match=>!match[2]!.includes('fill="none"'))?.[1]??''
const settings=(page:Page)=>page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true})
async function checkGear(control:Locator){
 await expect(control).toBeVisible()
 const svg=control.locator('svg'),gear=svg.locator('path')
 await expect(svg).toHaveCount(1);await expect(svg).toHaveAttribute('aria-hidden','true');await expect(svg).toHaveAttribute('viewBox','0 0 24 24')
 await expect(gear).toHaveCount(1);await expect(gear).toHaveAttribute('d',path);await expect(gear).toHaveAttribute('fill','currentColor');await expect(gear).toHaveAttribute('stroke','none')
 const metrics=await control.evaluate(button=>{
  const svg=button.querySelector<SVGSVGElement>('svg')!,path=svg.querySelector<SVGPathElement>('path')!,box=button.getBoundingClientRect(),icon=svg.getBoundingClientRect(),style=getComputedStyle(path),fg=style.fill
  const isSolid=(s:string)=>s!=='transparent'&&s!=='rgba(0, 0, 0, 0)'
  let bg=getComputedStyle(button,'::before').backgroundColor
  for(let el:Element|null=button;!isSolid(bg)&&el;el=el.parentElement)bg=getComputedStyle(el).backgroundColor
  const lum=(color:string)=>color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i]!,0)
  const a=lum(fg),b=lum(bg)
  return {width:box.width,height:box.height,inside:icon.left>=box.left&&icon.right<=box.right&&icon.top>=box.top&&icon.bottom<=box.bottom,iconWidth:icon.width,iconHeight:icon.height,color:style.color,fill:fg,stroke:style.stroke,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),hole:path.isPointInFill(new DOMPoint(12,12)),ring:path.isPointInFill(new DOMPoint(15,12))}
 })
 expect(Math.round(metrics.width*100)/100).toBeGreaterThanOrEqual(48);expect(Math.round(metrics.height*100)/100).toBeGreaterThanOrEqual(48);expect(metrics.inside).toBe(true);expect(metrics.iconWidth).toBeCloseTo(metrics.iconHeight,2)
 expect(metrics.fill).toBe(metrics.color);expect(metrics.stroke).toBe('none');expect(metrics.contrast).toBeGreaterThanOrEqual(3);expect(metrics.hole).toBe(false);expect(metrics.ring).toBe(true)
}
test('all settings entry points render the same local Material gear, preserve actual dialogs and focus in both themes and large text',async({page},info)=>{
 test.setTimeout(120000)
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.route('https://vector.openstreetmap.org/**',route=>route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)}))
 await page.goto('./')
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme);await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  for(const [width,scale] of [[1280,'100%'],[768,'100%'],[393,'100%'],[320,'200%']] as const){
   await page.setViewportSize({width,height:900});await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale);await page.mouse.move(1,1)
   const trigger=settings(page);await checkGear(trigger)
   // Side rail and mobile title share identical icon path, not duplicated mark-up.
   await trigger.focus();await page.keyboard.press('Enter');const dialog=page.getByRole('dialog',{name:'Настройки',exact:true});await expect(dialog).toBeVisible()
   await dialog.getByRole('button',{name:'Закрыть настройки'}).click();await expect(dialog).not.toBeVisible();await expect(trigger).toBeFocused()
   await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Закупки',exact:true}).click()
   const days=page.getByRole('button',{name:'Дни покупок',exact:true});await checkGear(days);await days.click();const shopping=page.getByRole('dialog',{name:'Дни покупок',exact:true});await expect(shopping).toBeVisible();await expect(shopping.getByRole('group',{name:'Когда удобно покупать'})).toBeVisible();await shopping.getByRole('button',{name:'Закрыть дни покупок'}).click();await expect(shopping).toHaveCount(0);await expect(days).toBeFocused()
   expect(await page.evaluate(width=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&innerWidth===width&&Math.abs((window.visualViewport?.width??innerWidth)-document.documentElement.clientWidth)<=1,width)).toBe(true)
   if(width===393||width===320)await page.screenshot({path:info.outputPath('settings-gear-'+theme+'-'+width+'.png'),animations:'disabled'})
   if(width===1280){await page.getByRole('button',{name:'Карта',exact:true}).click();await checkGear(settings(page));await settings(page).click();await expect(dialog).toBeVisible();await dialog.getByRole('button',{name:'Закрыть настройки'}).click();await expect(dialog).not.toBeVisible();await page.getByRole('button',{name:'Назад к разделу'}).click()}
   await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рацион',exact:true}).click()
  }
 }
})

test('the Material Icons original and license are local under the GitHub Pages subpath',async({page,context},info)=>{
 const base=new URL(info.project.use.baseURL!);base.port=String(Number(base.port)+1);base.pathname='/more-food/'
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto(base.href);await checkGear(settings(page));await settings(page).click()
 const requests:string[]=[];context.on('request',request=>requests.push(request.url()))
 const popupPromise=page.waitForEvent('popup');await page.getByRole('link',{name:'Лицензии и источники'}).click();const popup=await popupPromise
 await expect(popup).toHaveURL(new URL('licenses/index.html',base).href)
 for(const [name,filename] of [['Источник Material Icons Settings (Outlined)','NOTICE.md'],['Material Icons — Apache License 2.0','Apache-2.0.txt'],['Исходный Settings SVG 24 px','settings-outlined-24px.svg']] as const){
  const link=popup.getByRole('link',{name,exact:true});await expect(link).toBeVisible();const href=await link.getAttribute('href');expect(href).toBe('material-icons/'+filename)
  const response=await context.request.get(new URL(href!,popup.url()).href);expect(response.ok()).toBe(true)
  expect((await response.body()).equals(readFileSync(new URL('../public/licenses/material-icons/'+filename,import.meta.url)))).toBe(true)
 }
 expect(requests.every(url=>url.startsWith(base.origin+'/'))).toBe(true)
})
