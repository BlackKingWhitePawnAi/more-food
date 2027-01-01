import {expect,type Locator,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

/** The only mocked piece is the camera hardware. A real canvas MediaStream
 * supplies barcode pixels to video; the production decoder reads the frame. */
export async function presentBarcode(page:Page,code:string,{outsidePreview=false,awaitVideoFrame=false}:{outsidePreview?:boolean;awaitVideoFrame?:boolean}={}){
  const fixture=['gs1.png','upce.png','plain-qr.png','ean13.png','fiscal-qr.svg'].includes(code)
    ?'data:image/'+(code.endsWith('.svg')?'svg+xml':'png')+';base64,'+readFileSync(fileURLToPath(new URL('./fixtures/scanner/'+code,import.meta.url))).toString('base64'):undefined
  let digits=code
  if(digits.length===14&&digits.startsWith('0'))digits=digits.slice(1)
  if(digits.length===12)digits='0'+digits
  await page.evaluate(async({fixture,digits,outsidePreview,awaitVideoFrame})=>{
    const canvas=document.createElement('canvas');canvas.width=960;canvas.height=500
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='white';ctx.fillRect(0,0,960,500)
    if(fixture){
      const img=new Image();img.src=fixture;await img.decode()
      const scale=Math.min(440/img.width,440/img.height)
      ctx.imageSmoothingEnabled=false
      ctx.drawImage(img,(960-img.width*scale)/2,(500-img.height*scale)/2,img.width*scale,img.height*scale)
    }else{
      if(!/^(\d{8}|\d{13})$/.test(digits))throw new Error('Test camera supports EAN-13/UPC-A or named fixture')
      const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']
      const G=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111']
      const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'][Number(digits[0])]!
      let bits='101'
      const short=digits.length===8
      for(let i=short?0:1;i<(short?4:7);i++)bits+=(short||parity[i-1]==='L'?L:G)[Number(digits[i])]
      bits+='01010'
      for(let i=short?4:7;i<digits.length;i++)bits+=L[Number(digits[i])]!.replace(/[01]/g,bit=>bit==='0'?'1':'0')
      bits+='101'
      // Normal fixtures fit the visible centered 500px square; the explicit
      // offscreen specimen lies entirely in the hidden left sensor strip.
      const module=outsidePreview?2:4,start=outsidePreview?20:(960-bits.length*module)/2
      ctx.fillStyle='black';for(let i=0;i<bits.length;i++)if(bits[i]==='1')ctx.fillRect(start+i*module,80,module,340)
    }
    const current=Reflect.get(window,'testBarcodeScene') as {canvas:HTMLCanvasElement;track:MediaStreamTrack}|undefined
    if(current?.track.readyState==='live'){
      if(awaitVideoFrame){
        // captureStream is asynchronous: resuming decoding immediately after
        // drawImage can still decode the previous frame buffered by <video>.
        // Compare actual decoded camera pixels with the newly painted scene.
        const video=Array.from(document.querySelectorAll('video')).find(el=>el.srcObject instanceof MediaStream&&el.srcObject.getVideoTracks().includes(current.track))
        if(!video)throw new Error('Active fixture camera video not found')
        const probe=document.createElement('canvas');probe.width=96;probe.height=50
        const sample=probe.getContext('2d')!
        sample.drawImage(current.canvas,0,0,96,50)
        const previous=sample.getImageData(0,0,96,50).data
        sample.drawImage(canvas,0,0,96,50)
        const expected=sample.getImageData(0,0,96,50).data
        current.canvas.getContext('2d')!.drawImage(canvas,0,0)
        await new Promise<void>((resolve,reject)=>{
          let frame=0
          const timer=window.setTimeout(()=>{video.cancelVideoFrameCallback(frame);reject(new Error('New fixture pixels did not reach camera video'))},5000)
          const inspect=()=>{
            sample.drawImage(video,0,0,96,50)
            const actual=sample.getImageData(0,0,96,50).data
            // Permit video color conversion, but not a different barcode.
            let oldDistance=0,newDistance=0
            for(let i=0;i<expected.length;i+=4){oldDistance+=Math.abs(previous[i]!-actual[i]!);newDistance+=Math.abs(expected[i]!-actual[i]!)}
            if(newDistance<oldDistance/2){clearTimeout(timer);resolve()}
            else frame=video.requestVideoFrameCallback(inspect)
          }
          frame=video.requestVideoFrameCallback(inspect)
        })
      }else current.canvas.getContext('2d')!.drawImage(canvas,0,0)
      return
    }
    Object.defineProperty(navigator.mediaDevices,'enumerateDevices',{configurable:true,value:async()=>[]})
    let requests=0
    Object.defineProperty(window,'testBarcodeRequests',{configurable:true,value:()=>requests})
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
      requests++
      const stream=canvas.captureStream(12)
      const interval=window.setInterval(()=>{ctx.fillStyle='white';ctx.fillRect(0,0,1,1)},70)
      const track=stream.getVideoTracks()[0]!,stop=track.stop.bind(track)
      Reflect.set(window,'testBarcodeScene',{canvas,track})
      track.stop=()=>{clearInterval(interval);stop()}
      return stream
    }})
  },{fixture,digits,outsidePreview,awaitVideoFrame})
}
export async function scanCamera(page:Page,code:string,scanner:Locator=page.getByRole('dialog',{name:'Сканировать товар'})){
  await presentBarcode(page,code)
  const start=scanner.getByRole('button',{name:'Включить камеру',exact:true}),result=scanner.getByRole('region',{name:'Результат сканирования'})
  // If auto-start already requested an unavailable fixture, retry explicitly.
  // Otherwise allow the first automatic request to finish with prepared pixels.
  await expect.poll(async()=>await result.isVisible()||await start.isVisible(),{timeout:20000}).toBe(true)
  if(!await result.isVisible())await start.click()
  await expect(result).toBeVisible({timeout:20000})
}
export async function scanProductBarcode(page:Page,code:string,scope:Locator=page.getByRole('dialog',{name:/товар/i})){
  await presentBarcode(page,code)
  await scope.getByRole('button',{name:/^(Сканировать штрихкод|Сканировать заново)$/}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
  await scanCamera(page,code,scanner)
  await scanner.getByRole('button',{name:'Использовать штрихкод'}).click()
  await expect(scanner).toHaveCount(0)
}
