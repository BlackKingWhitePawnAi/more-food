import type {PictureTransform} from '../infrastructure/ocr/image-preparation'
export type CropRect={x:number;y:number;width:number;height:number}
export type CropPoint={x:number;y:number}
export const fullCrop=():CropRect=>({x:0,y:0,width:1,height:1})
const limit=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,n))
export function clampCrop(rect:CropRect):CropRect{
 const width=limit(rect.width,.1,1),height=limit(rect.height,.1,1)
 return {x:limit(rect.x,0,1-width),y:limit(rect.y,0,1-height),width,height}
}
export function cropFromCorners(a:CropPoint,b:CropPoint):CropRect{
 return clampCrop({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)})
}
export function moveCrop(rect:CropRect,dx:number,dy:number):CropRect{return clampCrop({...rect,x:rect.x+dx,y:rect.y+dy})}
export function scaleCrop(rect:CropRect,factor:number):CropRect{
 const width=limit(rect.width*factor,.1,1),height=limit(rect.height*factor,.1,1)
 return clampCrop({width,height,x:rect.x+(rect.width-width)/2,y:rect.y+(rect.height-height)/2})
}
export function cropTransform(rect:CropRect,rotate:PictureTransform['rotate']):PictureTransform{
 const r=clampCrop(rect)
 return {rotate,crop:{left:r.x,right:Math.max(0,1-r.x-r.width),top:r.y,bottom:Math.max(0,1-r.y-r.height)}}
}
export function cropEdge(rect:CropRect,key:keyof PictureTransform['crop'],value:number):CropRect{
 const c=cropTransform(rect,0).crop
 const paired={left:'right',right:'left',top:'bottom',bottom:'top'} as const
 c[key]=limit(value,0,.9-c[paired[key]])
 return clampCrop({x:c.left,y:c.top,width:1-c.left-c.right,height:1-c.top-c.bottom})
}
