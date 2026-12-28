/** A bounded second pass for faint or small linear labels. Never invent bars
 * or lower checksum/line agreement. Nearest-neighbour enlargement preserves
 * the sampled pixels (not detail); the decoder requires proportionally more
 * matching lines. Contrast percentiles ignore isolated saturated pixels. */
export function linearRescuePixels(image: ImageData): {data:Uint8ClampedArray<ArrayBuffer>;width:number;height:number;scale:number}|undefined {
  const {width,height,data}=image
  const pixels=width*height
  if(!Number.isSafeInteger(pixels)||pixels<=0||pixels>2_500_000||data.length!==pixels*4)return
  const luminance=new Uint8Array(pixels)
  const histogram=new Uint32Array(256)
  for(let i=0,j=0;i<pixels;i++,j+=4){
    const value=(77*data[j]!+150*data[j+1]!+29*data[j+2]!)>>>8
    luminance[i]=value
    histogram[value]=histogram[value]!+1
  }
  const trim=Math.floor(pixels*.005)
  let low=0,high=255,count=0
  while(low<255&&(count+=histogram[low]!)<=trim)low++
  count=0
  while(high>0&&(count+=histogram[high]!)<=trim)high--
  const range=high-low
  if(range<8)return // Uniform/near-uniform frames cannot supply reliable bars.
  const scale=Math.max(width,height)<=960&&pixels*4<=2_500_000?2:1
  if(scale===1&&range>=224)return // No useful contrast or scale improvement.
  const adjusted=new Uint8Array(256)
  for(let i=0;i<256;i++)adjusted[i]=Math.round(Math.max(0,Math.min(255,(i-low)*255/range)))
  const outWidth=width*scale,outHeight=height*scale
  const out=new Uint8ClampedArray(outWidth*outHeight*4)
  for(let y=0;y<outHeight;y++){
    const row=Math.floor(y/scale)*width
    for(let x=0;x<outWidth;x++){
      const value=adjusted[luminance[row+Math.floor(x/scale)]!]!
      const j=(y*outWidth+x)*4
      out[j]=out[j+1]=out[j+2]=value;out[j+3]=255
    }
  }
  return {data:out,width:outWidth,height:outHeight,scale}
}
