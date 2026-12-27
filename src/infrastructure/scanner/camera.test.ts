import { describe, expect, it, vi } from 'vitest'
import { cameraChoiceLabels, listCameras, preferredRearCamera, rearMainRank, requestOneX } from './camera'

const choices = [
  {deviceId:'ultra',label:'Back Ultra Wide Camera'},
  {deviceId:'main',label:'Back Wide Angle Camera'},
  {deviceId:'tele',label:'Back Telephoto Camera'},
  {deviceId:'front',label:'Front Camera'},
]

describe('camera preference',()=>{
  it('prefers one unambiguous labelled main rear device rather than ultrawide',()=>{
    expect(preferredRearCamera(choices,'ultra',choices[0]!.label)).toBe('main')
    expect(preferredRearCamera(choices,'main',choices[1]!.label)).toBeUndefined()
    expect(preferredRearCamera([...choices,{deviceId:'main2',label:'Rear Main Camera'}],'ultra','')).toBe('main2')
    expect(rearMainRank('Задняя основная камера')).toBe(2)
    expect(rearMainRank('Rear Standard 1x Camera')).toBe(2)
    expect(rearMainRank('Rear camera 1.0x')).toBe(2)
    expect(rearMainRank('Rear main 1,0х')).toBe(2)
    expect(rearMainRank('Rear standard 1×')).toBe(2)
    for(const label of ['Rear 0.5x Wide Camera','Rear 0.6x Wide Camera','Rear 0,7х Wide Camera','Rear Wide 0.7×','Rear 2x Wide Camera','Rear Wide 3×','Rear Fisheye Camera','Rear Fish-eye Wide Camera','Задняя сверх-широкоугольная камера','Back Ultra-Wide Camera','Back macro camera','Rear Telephoto Camera','Front Main Camera','Back Triple Camera','Back Dual Wide Camera','Задняя сверхширокоугольная камера','Camera 0 facing back']) {
      expect(rearMainRank(label)).toBe(0)
    }
  })
  it.each(['Back Super Wide Camera','Rear Super-Wide Camera','Back Superwide Camera',
    'Rear Extra Wide Camera','Rear Extra-Wide Camera','Back Extrawide Camera',
    'Back Super Wide Main 1x Camera','Rear Extra Wide Standard 1× Camera',
  ])('never auto-prefers a super/extra-wide lens, even with a 1x label: %s', label=>{
    expect(rearMainRank(label)).toBe(0)
    const generic={deviceId:'browser',label:'Camera 0 facing back'}
    const wide={deviceId:'wide',label}
    expect(preferredRearCamera([generic,wide],generic.deviceId,generic.label)).toBeUndefined()
    expect(preferredRearCamera([generic,wide,{deviceId:'main',label:'Back Main Camera'}],generic.deviceId,generic.label)).toBe('main')
  })
  it('does not guess from generic labels, order, duplicate rankings or already selected device',()=>{
    expect(preferredRearCamera([{deviceId:'0',label:'Camera 0 facing back'},{deviceId:'1',label:'Camera 1 facing back'}],'0','')).toBeUndefined()
    expect(preferredRearCamera([...choices,{deviceId:'duplicate',label:'Rear Wide Camera'}],'ultra','')).toBeUndefined()
    expect(preferredRearCamera(choices,'',choices[1]!.label)).toBeUndefined()
    expect(preferredRearCamera(choices,'main','')).toBeUndefined()
  })
  it('enumerates only distinct available video inputs and tolerates failure',async()=>{
    const media = {enumerateDevices:vi.fn().mockResolvedValue([
      {kind:'audioinput',deviceId:'mic',label:'Mic'},
      {kind:'videoinput',deviceId:'',label:''},
      {kind:'videoinput',...choices[0]},
      {kind:'videoinput',...choices[0]},
      {kind:'videoinput',...choices[1]},
    ])}
    expect(await listCameras(media as unknown as MediaDevices)).toEqual(choices.slice(0,2))
    media.enumerateDevices.mockRejectedValue(new Error('denied'))
    expect(await listCameras(media as unknown as MediaDevices)).toEqual([])
  })
  it('requests 1x only inside reported zoom range; unsupported or denied zoom is harmless',async()=>{
    const applyConstraints=vi.fn().mockResolvedValue(undefined)
    const track={getCapabilities:vi.fn().mockReturnValue({zoom:{min:0.5,max:4}}),getSettings:vi.fn().mockReturnValue({zoom:0.5}),applyConstraints}
    await requestOneX(track as unknown as MediaStreamTrack)
    expect(applyConstraints).toHaveBeenCalledWith({advanced:[{zoom:1}]})
    applyConstraints.mockClear()
    track.getSettings.mockReturnValue({zoom:1})
    await requestOneX(track as unknown as MediaStreamTrack)
    expect(applyConstraints).not.toHaveBeenCalled()
    track.getSettings.mockReturnValue({zoom:0.5})
    for(const caps of [{},{zoom:{min:2,max:4}},{zoom:{min:0.1,max:0.9}}]) {
      track.getCapabilities.mockReturnValue(caps)
      await requestOneX(track as unknown as MediaStreamTrack)
    }
    expect(applyConstraints).not.toHaveBeenCalled()
    track.getCapabilities.mockReturnValue({zoom:{min:0.5,max:4}})
    applyConstraints.mockRejectedValue(new Error('unsupported'))
    await expect(requestOneX(track as unknown as MediaStreamTrack)).resolves.toBeUndefined()
  })
})

describe('local camera switcher labels',()=>{
  it('localizes real Android generic numbers without inferring optics',()=>{
    expect(cameraChoiceLabels([
      {deviceId:'idA',label:'camera 1 facing front'},
      {deviceId:'idB',label:'camera 3 facing back'},
      {deviceId:'idC',label:'Camera2 2, facing back'},
      {deviceId:'idD',label:'camera 0 facing back'},
      {deviceId:'idE',label:'Camera 7'},
      {deviceId:'idF',label:'Back Wide Angle Camera'},
    ])).toEqual(['Передняя №1','Задняя №3','Задняя №2','Задняя №0','Камера №7','Back Wide Angle Camera'])
  })
  it('keeps unknown labels intact and distinguishes duplicates without leaking opaque IDs',()=>{
    expect(cameraChoiceLabels([
      {deviceId:'secret1',label:''},
      {deviceId:'secret2',label:'Vendor Objective'},
      {deviceId:'secret3',label:'Camera 0 facing back'},
      {deviceId:'secret4',label:'Camera 0 facing back'},
    ])).toEqual(['Вариант камеры 1','Vendor Objective','Задняя №0 (вариант 3)','Задняя №0 (вариант 4)'])
  })
})
