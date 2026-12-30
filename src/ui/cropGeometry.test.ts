import {expect,it} from 'vitest'
import {clampCrop,cropEdge,cropFromCorners,cropTransform,fullCrop,moveCrop,scaleCrop} from './cropGeometry'
it('maps free crop coordinates to bounded upright source and keeps at least ten percent',()=>{
 expect(cropTransform(cropFromCorners({x:.75,y:.8},{x:.25,y:.2}),90)).toMatchObject({rotate:90,crop:{left:.25,right:.25,top:.2,bottom:expect.closeTo(.2)}})
 expect(moveCrop({x:.1,y:.1,width:.4,height:.6},.9,.9)).toEqual({x:.6,y:.4,width:.4,height:.6})
 expect(scaleCrop(fullCrop(),.01).width).toBe(.1)
 const edge=cropEdge(fullCrop(),'left',1)
 expect(edge.x).toBeCloseTo(.9);expect(edge.width).toBeCloseTo(.1)
 expect(clampCrop({x:-1,y:-1,width:2,height:2})).toEqual(fullCrop())
})
