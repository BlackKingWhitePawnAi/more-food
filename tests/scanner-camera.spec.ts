import { expect, test, type Page } from '@playwright/test'

interface MockState {
  requests: string[]
  stops: string[]
  zooms: string[]
  active: number
  peak: number
  enumerations: number
  unavailable?: string
  delayed?: string
  release?: () => void
  endActive?: () => void
}
declare global { interface Window { testCamera: MockState } }

async function mockCameras(page: Page, generic = false) {
  await page.addInitScript(({ generic }) => {
    const choices = generic ? [
      {deviceId:'ultra',label:'Camera 0 facing back'},
      {deviceId:'main',label:'Camera 1 facing back'},
      {deviceId:'front',label:'Camera 2'},
    ] : [
      {deviceId:'ultra',label:'Back Ultra Wide Camera'},
      {deviceId:'main',label:'Back Wide Angle Camera'},
      {deviceId:'front',label:'Front Camera'},
    ]
    const state:MockState = {requests:[],stops:[],zooms:[],active:0,peak:0,enumerations:0}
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
      ctx.fillStyle='white';ctx.fillRect(0,0,80,60)
      const stream=canvas.captureStream(10)
      const track=stream.getVideoTracks()[0]!
      state.active++;state.peak=Math.max(state.peak,state.active)
      Object.defineProperty(track,'label',{value:choices.find(choice=>choice.deviceId===id)?.label??''})
      track.getSettings=()=>({deviceId:id,zoom:0.5} as MediaTrackSettings)
      track.getCapabilities=()=>id==='main'?({zoom:{min:0.5,max:4}} as MediaTrackCapabilities):({})
      track.applyConstraints=async constraints=>{
        if ((constraints?.advanced?.[0] as {zoom?:number}|undefined)?.zoom===1) state.zooms.push(id)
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
  },{generic})
}

async function openScanner(page:Page) {
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  return page.getByRole('dialog',{name:'Сканировать товар'})
}

test('auto prefers clearly labelled rear normal lens, requests 1x, allows manual switch and releases all streams',async({page})=>{
  await mockCameras(page)
  const scanner=await openScanner(page)
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual([])
  expect(await page.evaluate(()=>window.testCamera.enumerations)).toBe(0)
  await scanner.getByRole('button',{name:'Включить камеру'}).click()
  const select=scanner.getByRole('combobox',{name:'Камера / объектив'})
  await expect(select).toHaveValue('main')
  await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
  await expect(scanner.getByTestId('scanner-reticle')).toHaveAttribute('aria-hidden','true')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main'])
  expect(await page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra'])
  expect(await page.evaluate(()=>window.testCamera.zooms)).toEqual(['main'])
  await select.selectOption('main')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main'])
  await select.selectOption('front')
  await expect(select).toHaveValue('front')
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
  await scanner.getByRole('button',{name:'Включить камеру'}).click()
  const select=scanner.getByRole('combobox',{name:'Камера / объектив'})
  await expect(select).toHaveValue('ultra')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment'])
  expect(await page.evaluate(()=>window.testCamera.zooms)).toEqual([])
  await page.evaluate(()=>{window.testCamera.unavailable='main'})
  await select.selectOption('main')
  await expect(select).toHaveValue('ultra')
  await expect(scanner.getByTestId('scanner-camera-warning')).toContainText('Выбранная камера недоступна. Открыта доступная камера')
  await expect(scanner.getByRole('alert')).toContainText('Выбранная камера недоступна')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','ultra'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(1)
  expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
  await scanner.getByRole('button',{name:'Остановить камеру'}).click()
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await expect(select).not.toBeVisible()
})

test('closing during pending exact-device switch stops the old and late streams',async({page})=>{
  await mockCameras(page)
  const scanner=await openScanner(page)
  await scanner.getByRole('button',{name:'Включить камеру'}).click()
  const select=scanner.getByRole('combobox',{name:'Камера / объектив'})
  await expect(select).toHaveValue('main')
  await page.evaluate(()=>{window.testCamera.delayed='front'})
  await select.selectOption('front')
  await expect.poll(()=>page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','front'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await page.evaluate(()=>window.testCamera.release?.())
  await expect.poll(()=>page.evaluate(()=>window.testCamera.stops)).toEqual(['ultra','main','front'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
  await expect(scanner).not.toBeVisible()
})

test('unavailable automatic main-lens switch reopens browser-selected lens without looping',async({page})=>{
  await mockCameras(page)
  const scanner=await openScanner(page)
  await page.evaluate(()=>{window.testCamera.unavailable='main'})
  await scanner.getByRole('button',{name:'Включить камеру'}).click()
  await expect(scanner.getByRole('combobox',{name:'Камера / объектив'})).toHaveValue('ultra')
  await expect(scanner.getByTestId('scanner-camera-warning')).toContainText('Выбранная камера недоступна')
  expect(await page.evaluate(()=>window.testCamera.requests)).toEqual(['environment','main','ultra'])
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(1)
  expect(await page.evaluate(()=>window.testCamera.peak)).toBe(1)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  expect(await page.evaluate(()=>window.testCamera.active)).toBe(0)
})
