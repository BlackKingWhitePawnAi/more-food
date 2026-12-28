/** Synthetic EAN barcode on a flat background, sampled with subpixel blur,
 * slight cylindrical distortion and rotation. No photos or user data. */
export function linearLabel({digits='4670167514250',module=1.7,contrast=40,angle=0,curve=2,blur=.6,invert=false,width=480,height=320}:{
 digits?:string;module?:number;contrast?:number;angle?:number;curve?:number;blur?:number;invert?:boolean;width?:number;height?:number
}={}){
 const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']
 const G=['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111']
 const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'][Number(digits[0])]!
 let bits='101'
 for(let i=1;i<7;i++)bits+=(parity[i-1]==='L'?L:G)[Number(digits[i])]
 bits+='01010'
 for(let i=7;i<13;i++)bits+=L[Number(digits[i])]!.replace(/[01]/g,b=>b==='1'?'0':'1')
 bits+='101'
 const data=new Uint8ClampedArray(width*height*4)
 const radians=angle*Math.PI/180,c=Math.cos(radians),s=Math.sin(radians)
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  let value=0
  for(let k=0;k<9;k++){
   const dx=x-width/2+(k%3-1)*blur,dy=y-height/2+(Math.floor(k/3)-1)*blur
   const bx=dx*c+dy*s,by=-dx*s+dy*c,pos=bx/module+47.5+curve*(bx/(47.5*module))**3
   value+=Math.abs(by)<26&&bits[Math.floor(pos)]==='1'?128-contrast/2:128+contrast/2
  }
  value/=9;if(invert)value=255-value
  const j=(y*width+x)*4;data[j]=data[j+1]=data[j+2]=value;data[j+3]=255
 }
 return {data,width,height}
}
