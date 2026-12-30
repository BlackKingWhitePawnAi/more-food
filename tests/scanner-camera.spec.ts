import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import { expect, test, type Page, type Locator } from '@playwright/test'

interface MockState {
  requests: string[]
  stops: string[]
  zooms: string[]
  controls?: {torch?:boolean;zoom?:number}[]
  active: number
  peak: number
  enumerations: number
  unavailable?: string
  delayed?: string
  release?: () => void
  endActive?: () => void
  hideBrowserDeviceId?: boolean
  frameColor?: string
}
declare global { interface Window { testCamera: MockState } }

async function mockCameras(page: Page, generic = false,setup:Partial<MockState>={}) {
  await page.addInitScript(({ generic,setup }) => {
    const choices = generic ? [
      {deviceId:'front',label:'camera 1 facing front'},
      {deviceId:'extra',label:'camera 3 facing back'},
      {deviceId:'main',label:'camera 2 facing back'},
      {deviceId:'ultra',label:'camera 0 facing back'},
    ] : [
      {deviceId:'ultra',label:'Back Ultra Wide Camera'},
      {deviceId:'main',label:'Back Wide Angle Camera'},
      {deviceId:'front',label:'Front Camera'},
    ]
    const state:MockState = {requests:[],stops:[],zooms:[],active:0,peak:0,enumerations:0,...setup}
    window.testCamera = state
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{value:async()=>{
      state.enumerations++
      return choices.map(choice=>({...choice,kind:'videoinput',groupId:'group'}))
    }})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async(constraints:MediaStreamConstraints)=>{
      const options = constraints.video as MediaTrackConstraints
      const exact = (options.deviceId as ConstrainDOMStringParameters | undefined)?.exact
      const id = typeof exact === 'string' ? exact : 'ultra'
      state.requests.push(typeof exact === 'string' ? id : 'environment')
      if (state.unavailable === id) throw new DOMException('Unavailable','NotReadableError')
      if (state.delayed === id) await new Promise<void>(resolve=>{state.release=resolve})
      const canvas=document.createElement('canvas')
      canvas.width=80;canvas.height=60
      const ctx=canvas.getContext('2d')!
      ctx.fillStyle=state.frameColor??'white';ctx.fillRect(0,0,80,60)
      const stream=canvas.captureStream(10)
      const track=stream.getVideoTracks()[0]!
      state.active++;state.peak=Math.max(state.peak,state.active)
      Object.defineProperty(track,'label',{value:choices.find(choice=>choice.deviceId===id)?.label??''})
      let zoom=.5,torch=false
      track.getSettings=()=>({...(state.hideBrowserDeviceId&&typeof exact!=='string'?{}:{deviceId:id}),zoom,torch} as MediaTrackSettings)
      track.getCapabilities=()=>id==='main'?({zoom:{min:0.5,max:4,step:.1},torch:true} as MediaTrackCapabilities):({})
      track.applyConstraints=async constraints=>{
        const change=constraints?.advanced?.[0] as {zoom?:number;torch?:boolean}|undefined
        if(change?.zoom===1)state.zooms.push(id)
        if(change){state.controls??=[];state.controls.push(change);if(change.zoom!==undefined)zoom=change.zoom;if(change.torch!==undefined)torch=change.torch}
      }
      const stop=track.stop.bind(track)
      track.stop=()=>{
        if(track.readyState==='live'){state.stops.push(id);state.active--}
        stop()
      }
      state.endActive=()=>track.dispatchEvent(new Event('ended'))
      // Ensure a fresh frame is available to video.play after attachment.
      requestAnimationFrame(()=>ctx.fillRect(0,0,80,60))
      return stream
    }})
  },{generic,setup})
}

async function openScanner(page:Page) {
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual([])
  expect(await page.evaluate(()=>window.testCamera.enumerations)).toBe(0)
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  return page.getByRole('dialog',{name:'Сканировать товар'})
}

test('auto prefers clearly labelled rear normal lens, requests 1x, allows manual switch and releases all streams',async({page})=>{
  await mockCameras(page)
  const scanner=await openScanner(page)

  await scanner.getByText('Настройки камеры',{exact:true}).click()
  const choices=scanner.getByRole('group',{name:'Камера / объектив'})
  await expect(choices.getByRole('button',{name:'Back Wide Angle Camera'})).toHaveAttribute('aria-pressed','true')
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await expect(scanner.getByTestId('scanner-reticle')).toHaveAttribute('aria-hidden','true')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main'])
  expect(await page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra'])
  expect(await page.evaluate(()=>window.testCamera.zooms)).toEqual(['main'])
  await choices.getByRole('button',{name:'Back Wide Angle Camera'}).click()
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main'])
  const front=choices.getByRole('button',{name:'Передняя камера'})
  await front.focus()
  await front.press('Enter')
  await expect(front).toHaveAttribute('aria-pressed','true')
  await expect(front).toBeFocused()
  expect(await page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra','main'])
  expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
  await page.evaluate(()=>window.testCamera.endActive?.())
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера отключена')
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await expect(scanner.getByRole('button',{name:'Включить камеру'})).toBeVisible()
  await expect(scanner.getByTestId('scanner-reticle')).not.toBeVisible()
})

test('generic labels retain browser choice and unavailable manual camera restores previous stream',async({page})=>{
  await mockCameras(page,true)
  const scanner=await openScanner(page)
  await scanner.getByText('Настройки камеры',{exact:true}).click()
  const choices=scanner.getByRole('group',{name:'Камера / объектив'})
  await expect(choices.getByRole('button',{name:'Задняя №0'})).toHaveAttribute('aria-pressed','true')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment'])
  expect(await page.evaluate(()=>window.testCamera.zooms)).toEqual([])
  await page.evaluate(()=>{window.testCamera.unavailable='main'})
  await choices.getByRole('button',{name:'Задняя №2'}).click()
  await expect(choices.getByRole('button',{name:'Задняя №0'})).toHaveAttribute('aria-pressed','true')
  await expect(scanner.getByTestId('scanner-camera-warning')).toContainText('Выбранная камера недоступна. Открыта доступная камера')
  await expect(scanner.getByRole('alert')).toContainText('Выбранная камера недоступна')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','ultra'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(1)
  expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await expect(choices).not.toBeVisible()
})

test('closing during pending exact-device switch stops the old and late streams',async({page})=>{
  await mockCameras(page)
  const scanner=await openScanner(page)
  await scanner.getByText('Настройки камеры',{exact:true}).click()
  const choices=scanner.getByRole('group',{name:'Камера / объектив'})
  await expect(choices.getByRole('button',{name:'Back Wide Angle Camera'})).toHaveAttribute('aria-pressed','true')
  await page.evaluate(()=>{window.testCamera.delayed='front'})
  await choices.getByRole('button',{name:'Передняя камера'}).click()
  await expect(choices.getByRole('button',{name:'Передняя камера'})).toHaveAttribute('aria-disabled','true')
  await expect.poll(()=>page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','front'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await page.evaluate(()=>window.testCamera.release?.())
  await expect.poll(()=>page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra','main','front'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await expect(scanner).not.toBeVisible()
})

test('unavailable automatic main-lens switch reopens browser-selected lens without looping',async({page})=>{
  await mockCameras(page,false,{unavailable:'main'})
  const scanner=await openScanner(page)
  await scanner.getByText('Настройки камеры',{exact:true}).click()
  await expect(scanner.getByRole('group',{name:'Камера / объектив'}).getByRole('button',{name:'Back Ultra Wide Camera'})).toHaveAttribute('aria-pressed','true')
  await expect(scanner.getByTestId('scanner-camera-warning')).toContainText('Выбранная камера недоступна')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','ultra'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(1)
  expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})

async function unbrokenWord(item:Locator,word:string){
  return item.evaluate((element,word)=>{
    const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT)
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      const offset=node.textContent?.indexOf(word)??-1
      if(offset<0)continue
      const range=document.createRange()
      range.setStart(node,offset);range.setEnd(node,offset+word.length)
      return range.getClientRects().length===1
    }
    return false
  },word)
}

test('unknown active camera ID keeps browser-choice status and allows direct manual selection',async({page})=>{
  await mockCameras(page,true,{hideBrowserDeviceId:true})
  const scanner=await openScanner(page)
  await scanner.getByText('Настройки камеры',{exact:true}).click()
  const choices=scanner.getByRole('group',{name:'Камера / объектив'})
  await expect(scanner.getByText('Текущая камера выбрана браузером.')).toBeVisible()
  await expect(choices.locator('button[aria-pressed=true]')).toHaveCount(0)
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment'])
  await choices.getByRole('button',{name:'Задняя №2'}).click()
  await expect(choices.getByRole('button',{name:'Задняя №2'})).toHaveAttribute('aria-pressed','true')
  await expect(scanner.getByText('Текущая камера выбрана браузером.')).toHaveCount(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})

for(const width of [320,393]){
  test('in-app camera switcher fits '+width+'px at 200% text and uses actual camera numbers',async({page,isMobile},testInfo)=>{
    test.skip(!isMobile)
    await page.setViewportSize({width,height:800})
    await mockCameras(page,true)
    const scanner=await openScanner(page)
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%'})
    const title=scanner.getByRole('heading',{name:'Сканер товара'})
    const start=scanner.getByRole('button',{name:'Закрыть сканер'})
    await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
    expect(await unbrokenWord(title,'Сканер')).toBe(true)
    expect(await unbrokenWord(title,'товара')).toBe(true)
    expect(await start.evaluate(el=>el.getBoundingClientRect().width>=48&&el.getBoundingClientRect().height>=48)).toBe(true)
    await scanner.screenshot({path:testInfo.outputPath('scanner-200-'+width+'.png')})
    // Host and Android can resolve system-ui to different metrics. Exercise
    // common Linux fallback fonts without replacing the default-font checks.
    for(const font of ['Arial, sans-serif','DejaVu Sans, sans-serif']){
      await page.evaluate(font=>{document.documentElement.style.fontFamily=font},font)
      expect(await unbrokenWord(title,'Сканер')).toBe(true)
      expect(await unbrokenWord(title,'товара')).toBe(true)
      expect(await start.evaluate(el=>el.getBoundingClientRect().width>=48&&el.getBoundingClientRect().height>=48)).toBe(true)
      expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    }
    await page.evaluate(()=>{document.documentElement.style.fontFamily='';document.documentElement.style.fontSize='100%'})
    await scanner.getByText('Настройки камеры',{exact:true}).click()
  const choices=scanner.getByRole('group',{name:'Камера / объектив'})
    await expect(choices.getByRole('button',{name:'Задняя №0'})).toHaveAttribute('aria-pressed','true')
    expect(await unbrokenWord(choices.getByRole('button',{name:'Задняя №0'}),'Задняя №0')).toBe(true)
    await choices.screenshot({path:testInfo.outputPath('camera-switcher-100-'+width+'.png')})
    await page.evaluate(()=>{document.documentElement.style.fontSize='200%'})
    await expect(choices.getByRole('button')).toHaveCount(4)
    await expect(choices.getByRole('combobox')).toHaveCount(0)
    expect(await choices.evaluate(el=>[...el.querySelectorAll('button')].every(button=>{
      const box=button.getBoundingClientRect()
      return box.width>=48&&box.height>=48&&button.scrollWidth<=button.clientWidth+1
    }))).toBe(true)
    expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    await choices.screenshot({path:testInfo.outputPath('camera-switcher-'+width+'.png')})
    await choices.getByRole('button',{name:'Задняя №3'}).click()
    await expect(choices.getByRole('button',{name:'Задняя №3'})).toHaveAttribute('aria-pressed','true')
    await choices.getByRole('button',{name:'Передняя №1'}).click()
    await expect(choices.getByRole('button',{name:'Передняя №1'})).toHaveAttribute('aria-pressed','true')
    expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','extra','front'])
    expect(await page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra','extra'])
    expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
    await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    expect(await page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra','extra','front'])
    expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
    await expect(choices).not.toBeVisible()
    await expect(scanner).not.toBeVisible()
  })
}

test('camera view keeps controls and actionable status without persistent long descriptions in either scanner',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await mockCameras(page,true)
  const product=await openScanner(page)
  if(isMobile)await page.evaluate(()=>{document.documentElement.style.fontSize='200%'})
  async function check(scanner:Locator,status:string){
    await expect(scanner.getByRole('group',{name:'Камера / объектив'})).not.toBeVisible()
    await scanner.getByText('Настройки камеры',{exact:true}).click()
    await expect(scanner.getByRole('group',{name:'Камера / объектив'}).getByRole('button',{name:'Задняя №0'})).toHaveAttribute('aria-pressed','true')
    await expect(scanner.getByRole('status').filter({hasText:'Поиск кода'})).toHaveCount(1)
    await expect(scanner.getByText(status,{exact:true})).toHaveCount(0)
    await expect(scanner.getByText(/Выберите заднюю камеру|По номеру камеры нельзя|Поместите код в рамку|При бликах измените угол/)).toHaveCount(0)
    await expect(scanner.getByRole('button',{name:'Закрыть сканер'})).toBeVisible()
    expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  }
  await check(product,'Поиск штрихкода…')
  await product.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(product).toHaveCount(0)
  await page.getByRole('button',{name:'Открыть сканер'}).click()
  const header=page.getByRole('dialog',{name:'Сканер',exact:true})
  await check(header,'Сканируем…')
  await header.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(header).toHaveCount(0)
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})

test('automatic square scanner preview has one sweep, compact controls and reduced motion',async({page,isMobile})=>{
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addInitScript(()=>document.documentElement.style.fontSize='200%')}
 await mockCameras(page,true);const scanner=await openScanner(page)
 const preview=scanner.getByTestId('scanner-preview'),reticle=scanner.getByTestId('scanner-reticle'),line=scanner.getByTestId('scanner-scan-line')
 await expect(reticle).toBeVisible();await expect(preview).toHaveAttribute('data-scanning','true')
 const size=await preview.boundingBox();expect(Math.abs(size!.width-size!.height)).toBeLessThan(1)
 expect(await preview.locator('video').evaluate(el=>getComputedStyle(el).objectFit)).toBe('cover')
 expect(await line.evaluate(el=>getComputedStyle(el).animationName)).not.toBe('none')
 await expect(scanner.getByRole('group',{name:'Камера / объектив'})).not.toBeVisible()
 await expect(scanner.getByRole('button',{name:'Включить камеру'})).toHaveCount(0)
 await expect(scanner.getByRole('button',{name:'Остановить камеру'})).toHaveCount(0)
 expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await page.emulateMedia({reducedMotion:'reduce'});expect(await line.evaluate(el=>getComputedStyle(el).animationName)).toBe('none')
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click();await expect(line).toHaveCount(0)
 expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})

test('native torch and pinch zoom in the square preview, unsupported camera has no torch',async({page,isMobile})=>{
 await mockCameras(page)
 const scanner=await openScanner(page),preview=scanner.getByTestId('scanner-preview')
 const torch=scanner.getByRole('button',{name:'Включить фонарь'})
 await expect(torch).toBeVisible()
 const box=(await preview.boundingBox())!,button=(await torch.boundingBox())!
 expect(button.width).toBeGreaterThanOrEqual(48)
 expect(Math.abs(box.x+box.width-button.x-button.width-8)).toBeLessThan(2)
 expect(Math.abs(box.y+box.height-button.y-button.height-8)).toBeLessThan(2)
 await torch.click()
 await expect(scanner.getByRole('button',{name:'Выключить фонарь'})).toHaveAttribute('aria-pressed','true')
 expect(await page.evaluate(()=>window.testCamera.controls)).toContainEqual({torch:true})
 if(isMobile){
   const session=await page.context().newCDPSession(page);const x=box.x+box.width/2,y=box.y+box.height/2
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-20,y,id:1},{x:x+20,y,id:2}]})
   await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-60,y,id:1},{x:x+60,y,id:2}]})
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   await expect.poll(()=>page.evaluate(()=>window.testCamera.controls?.some(c=>c.zoom===3))).toBe(true)
 }
 await scanner.getByText('Настройки камеры',{exact:true}).click()
 await scanner.getByRole('button',{name:'Передняя камера'}).click()
 await expect(scanner.getByRole('button',{name:/фонарь/})).toHaveCount(0)
 await expect(preview).toHaveAttribute('data-zoomable','false')
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})

test('all camera entrypoints keep the measured guide and scan line but draw no corners',async({page,isMobile},testInfo)=>{
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addInitScript(()=>document.documentElement.style.fontSize='200%')}
 await mockCameras(page,false,{frameColor:'#253629'})
 const product=await openScanner(page)
 async function check(scanner:Locator,entry:string){
   const preview=scanner.getByTestId('scanner-preview'),guide=scanner.getByTestId('scanner-reticle'),line=scanner.getByTestId('scanner-scan-line')
   await expect(guide).toBeVisible()
   await expect(preview).toHaveAttribute('data-scanning','true')
   await expect(line).toBeVisible()
   const geometry=await guide.evaluate(el=>{
     const style=getComputedStyle(el),rect=el.getBoundingClientRect(),parent=el.parentElement!.getBoundingClientRect()
     return {backgroundImage:style.backgroundImage,backgroundColor:style.backgroundColor,borderWidth:style.borderTopWidth,
       borderRightWidth:style.borderRightWidth,borderBottomWidth:style.borderBottomWidth,borderLeftWidth:style.borderLeftWidth,
       boxShadow:style.boxShadow,outlineStyle:style.outlineStyle,pointerEvents:style.pointerEvents,
       insetX:(rect.left-parent.left)/parent.width,insetY:(rect.top-parent.top)/parent.height,
       widthRatio:rect.width/parent.width,heightRatio:rect.height/parent.height,
       square:Math.abs(parent.width-parent.height),radius:getComputedStyle(el.parentElement!).borderTopLeftRadius}
   })
   expect(geometry).toMatchObject({backgroundImage:'none',backgroundColor:'rgba(0, 0, 0, 0)',borderWidth:'0px',
     borderRightWidth:'0px',borderBottomWidth:'0px',borderLeftWidth:'0px',boxShadow:'none',outlineStyle:'none',pointerEvents:'none'})
   expect(geometry.insetX).toBeCloseTo(.1,2);expect(geometry.insetY).toBeCloseTo(.1,2)
   expect(geometry.widthRatio).toBeCloseTo(.8,2);expect(geometry.heightRatio).toBeCloseTo(.8,2)
   expect(geometry.square).toBeLessThan(1);expect(parseFloat(geometry.radius)).toBeGreaterThan(0)
   expect(await line.evaluate(el=>getComputedStyle(el).animationName)).not.toBe('none')
   expect(await line.evaluate(el=>getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
   await preview.screenshot({path:testInfo.outputPath(entry+'-no-corners.png')})
   expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
   await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
   await expect(scanner).toHaveCount(0)
   expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
 }
 await check(product,'catalogue')
 await openCatalogueCreate(page,'product')
 const draft=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await draft.getByRole('button',{name:'Сканировать штрихкод',exact:true}).click()
 await check(page.getByRole('dialog',{name:'Сканировать товар',exact:true}),'product-editor')
 await draft.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(draft).toHaveCount(0)
 await page.getByRole('button',{name:'Открыть сканер'}).click()
 await check(page.getByRole('dialog',{name:'Сканер',exact:true}),'header')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 await openNewRecipe(page)
 await page.getByRole('button',{name:'Сканировать товар 1',exact:true}).click()
 await check(page.getByRole('dialog',{name:'Сканировать товар',exact:true}),'recipe')
 expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
})
