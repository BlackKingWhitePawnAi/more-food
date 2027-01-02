import {describe,expect,it} from 'vitest'
import {chooseNoticePlacement,type NoticeRect} from './notificationPlacement'
const rect=(left:number,top:number,right:number,bottom:number):NoticeRect=>({left,top,right,bottom})
function overlaps(a:NoticeRect,b:NoticeRect){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}
describe('passive notification placement',()=>{
  it('prefers a free desktop side even when a dialog has its own free space',()=>{
    const viewport=rect(12,8,1268,792),modal=rect(336,32,944,768)
    const placement=chooseNoticePlacement(viewport,modal,[],420,180,112,48,8)
    expect(placement.mode).toBe('full')
    expect(overlaps(placement.rect,modal)).toBe(false)
    expect(placement.edge).toBe('top')
  })
  it('keeps mobile fields, footer and QR free without shrinking the dialog',()=>{
    const viewport=rect(12,8,381,792)
    const controls=[rect(328,16,381,64),rect(12,100,381,148),rect(12,152,381,200),rect(12,400,381,690),rect(12,704,381,760)]
    const placement=chooseNoticePlacement(viewport,viewport,controls,420,180,112,48,8)
    expect(placement.mode).toBe('compact')
    expect(controls.every(control=>!overlaps(placement.rect,control))).toBe(true)
    expect(chooseNoticePlacement(viewport,viewport,controls,420,180,112,48,8)).toEqual(placement)
  })
  it('offers a safe compact disclosure where a complete stack cannot fit',()=>{
    const viewport=rect(12,24,308,344),qr=rect(12,72,308,296)
    const placement=chooseNoticePlacement(viewport,viewport,[qr],420,180,112,48,8)
    expect(placement.mode).toBe('compact')
    expect(overlaps(placement.rect,qr)).toBe(false)
    expect(placement.rect.bottom-placement.rect.top).toBeGreaterThanOrEqual(48)
  })
  it('rejects a large central hole when both edges have no safe touch target',()=>{
    const viewport=rect(12,8,388,792)
    const top=rect(12,8,388,240),bottom=rect(12,560,388,792)
    expect(chooseNoticePlacement(viewport,viewport,[top,bottom],420,180,112,48,8).mode).toBe('deferred')
  })
  it('uses bottom edge when top is obstructed, without anchoring a card to an interior gap',()=>{
    const viewport=rect(12,8,388,792),top=rect(12,8,388,240)
    const p=chooseNoticePlacement(viewport,viewport,[top],420,180,112,48,8)
    expect(p.mode).toBe('full');expect(p.edge).toBe('bottom');expect(p.rect.bottom).toBe(viewport.bottom)
  })
  it('keeps announcements queued when no touch target can physically fit',()=>{
    const viewport=rect(12,24,308,160)
    expect(chooseNoticePlacement(viewport,viewport,[viewport],420,180,112,48,8).mode).toBe('deferred')
    const narrow=rect(12,24,52,344)
    expect(chooseNoticePlacement(narrow,narrow,[],420,180,112,48,8).mode).toBe('deferred')
  })
})
