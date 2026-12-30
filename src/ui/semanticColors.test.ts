import {chartColors} from '../design/render-tokens'
import {expect,it} from 'vitest'
import {readFileSync} from 'node:fs'
const css=readFileSync(new URL('../design/tokens.css',import.meta.url),'utf8')
type Rgb=[number,number,number]
function rgb(role:string):Rgb {
  const hex=new RegExp('--'+role+':\\s*#([0-9a-f]{6})\\b','i').exec(css)?.[1]
  if(!hex)throw Error('Missing color role '+role)
  return [0,2,4].map(i=>Number.parseInt(hex.slice(i,i+2),16)) as Rgb
}
function luminance(color:Rgb){
  const channels=color.map(c=>c/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
  return channels[0]!*.2126+channels[1]!*.7152+channels[2]!*.0722
}
function contrast(a:Rgb,b:Rgb){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
function blend(bg:Rgb,fg:Rgb,alpha:number):Rgb{return bg.map((x,i)=>Math.round(x*(1-alpha)+fg[i]!*alpha)) as Rgb}
it('semantic paired on-colors meet normal text contrast, interactive outlines contrast with surface',()=>{
  for(const [bg,fg] of [['primary','on-primary'],['primary-container','on-primary-container'],['secondary','on-secondary'],['secondary-container','on-secondary-container'],
    ['surface','on-surface'],['surface-container','on-surface-variant'],['surface-container-low','on-surface-variant'],['error','on-error'],['error-container','on-error-container'],
    ['inverse-surface','inverse-on-surface'],['inverse-surface','inverse-primary']] as const)expect(contrast(rgb(bg),rgb(fg)),bg+'/'+fg).toBeGreaterThanOrEqual(4.5)
  for(const role of ['outline','primary','error'])expect(contrast(rgb(role),rgb('surface')),role).toBeGreaterThanOrEqual(3)
})
it('snackbar standard icon state layers keep icon contrast in inverse and error containers',()=>{
  for(const [surface,on] of [['inverse-surface','inverse-on-surface'],['error-container','on-error-container']] as const){
    const bg=rgb(surface),fg=rgb(on)
    for(const alpha of [0,.12,.18])expect(contrast(blend(bg,fg,alpha),fg)).toBeGreaterThanOrEqual(7)
  }
})

it('dark theme semantic text pairs and control outlines meet contrast thresholds',()=>{
 const dark=css.split(':root[data-theme="dark"]')[1]!
 function darkRgb(role:string):Rgb{
  const match=new RegExp('--'+role+':\\s*#([0-9a-f]{6})\\b','i').exec(dark)?.[1]
  if(!match)throw Error('Missing dark role '+role)
  return [0,2,4].map(i=>Number.parseInt(match.slice(i,i+2),16)) as Rgb
 }
 for(const [bg,fg] of [['primary','on-primary'],['primary-container','on-primary-container'],['secondary','on-secondary'],['secondary-container','on-secondary-container'],['surface','on-surface'],['surface-container','on-surface-variant'],['surface-container-low','on-surface-variant'],['error','on-error'],['error-container','on-error-container'],['inverse-surface','inverse-on-surface'],['inverse-surface','inverse-primary']] as const)expect(contrast(darkRgb(bg),darkRgb(fg)),bg+'/'+fg).toBeGreaterThanOrEqual(4.5)
 for(const role of ['outline','primary','error'])expect(contrast(darkRgb(role),darkRgb('surface')),role).toBeGreaterThanOrEqual(3)
})

it('renderer palettes are matched to the same semantic CSS color roles',()=>{
 const mapping={primary:'primary',secondary:'on-secondary-container',outline:'outline',ink:'on-surface',gold:'secondary',surface:'surface',empty:'surface-container',container:'primary-container',unknown:'secondary-container',border:'outline-variant'} as const
 for(const theme of ['light','dark'] as const){
  const source=theme==='light'?css.split(':root[data-theme="dark"]')[0]!:css.split(':root[data-theme="dark"]')[1]!
  for(const [key,role] of Object.entries(mapping)){
   const value=new RegExp('--'+role+':\\s*#([0-9a-f]{6})\\b','i').exec(source)?.[1]
   expect(chartColors[theme][key as keyof typeof mapping],theme+'/'+role).toBe('#'+value)
  }
 }
})

it('glass tint and interaction layers remain legible over white and black in both themes',()=>{
  const read=(source:string,role:string):Rgb=>{
    const hex=new RegExp('--'+role+':\\s*#([0-9a-f]{6})\\b','i').exec(source)?.[1]
    if(!hex)throw Error('Missing '+role)
    return [0,2,4].map(i=>Number.parseInt(hex.slice(i,i+2),16)) as Rgb
  }
  const value=(role:string,source=css)=>Number((new RegExp('--'+role+':\\s*([0-9]+)%').exec(source)??new RegExp('--'+role+':\\s*([0-9]+)%').exec(css))?.[1])/100
  for(const source of css.split(':root[data-theme="dark"]')){
    for(const [base,on] of [['inverse-surface','inverse-on-surface'],['error-container','on-error-container']] as const){
      const fg=read(source,on)
      for(const backdrop of [[0,0,0],[255,255,255]] as Rgb[]){
        const glass=blend(backdrop,read(source,base),value('glass-surface-opacity',source))
        for(const opacity of [0,value('glass-hover-opacity'),value('glass-pressed-opacity')])expect(contrast(blend(glass,fg,opacity),fg),base).toBeGreaterThanOrEqual(7)
      }
    }
  }
})
