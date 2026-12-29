import {expect,test,type Page} from '@playwright/test'
import {linearLabel} from './fixtures/scanner/linear-label'

async function camera(page:Page,digits:string){
 const fixture=linearLabel({digits,width:480,height:720})
 await page.evaluate(({width,height,base64})=>{
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d')!
  const bytes=Uint8ClampedArray.from(atob(base64),char=>char.charCodeAt(0))
  const image=new ImageData(bytes,width,height)
  ctx.putImageData(image,0,0)
  const current=Reflect.get(window,'testPortraitScene') as {canvas:HTMLCanvasElement;track:MediaStreamTrack;setImage:(i:ImageData)=>void}|undefined
  if(current?.track.readyState==='live'){current.setImage(image);return}
  Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>[]})
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
   const stream=canvas.captureStream(12)
   let frame=image
   const timer=window.setInterval(()=>ctx.putImageData(frame,0,0),85)
   const track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track)
   Reflect.set(window,'testPortraitScene',{canvas,track,setImage:(i:ImageData)=>{frame=i}})
   track.stop=()=>{clearInterval(timer);stop()}
   return stream
  }})
 },{width:fixture.width,height:fixture.height,base64:Buffer.from(fixture.data).toString('base64')})
}
async function counts(page:Page){return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,names=['products','stockLots','stockOperations'],tx=db.transaction(names,'readonly')
  const requests=names.map(name=>tx.objectStore(name).count())
  tx.oncomplete=()=>{db.close();resolve(requests.map(r=>r.result))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}

test('real decoder recognizes faint small EAN13 in portrait camera, never accepts altered checksum or auto-saves',async({page,context,isMobile})=>{
 test.setTimeout(60000)
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const external:string[]=[]
 context.on('request',request=>{if(!request.url().startsWith('http://127.0.0.1:'))external.push(request.url())})
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await camera(page,'4670167514251')
 await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
 const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
 const before=await counts(page)
 await expect(scanner.getByTestId('scanner-reticle')).toBeVisible()
 await page.waitForTimeout(1500)
 await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toHaveCount(0)
 await camera(page,'4670167514250')
 await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4670167514250',{timeout:20000})
 await expect(scanner.getByRole('heading',{name:'Товар не найден в каталоге'})).toBeVisible()
 expect(await counts(page)).toEqual(before)
 expect(external).toEqual([])
})
