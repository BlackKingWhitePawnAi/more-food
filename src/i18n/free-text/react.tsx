import {useEffect,useState} from 'react'
import {Badge} from '../../ui/components'
import {ExpansionItem} from '../../ui/ExpansionItem'
import {SearchSelect,type SearchOption} from '../../ui/SearchSelect'
import {canonicalLocale} from '../locale'
import {useLocale} from '../react'
import {originalTextStorage,type OriginalTextRef} from './storage'
import styles from './OriginalLanguage.module.css'

type Kind=OriginalTextRef['kind']
type Field=OriginalTextRef['field']
type Texts=Partial<Record<Field,string|undefined>>
type Languages=Partial<Record<Field,string|undefined>>
type Chosen=Partial<Record<Field,{text:string;locale:string|undefined}>>
const languageCodes=[
 'aa','ab','ae','af','ak','am','an','ar','as','av','ay','az','az-Cyrl','az-Latn','ba','be','bg','bh','bi','bm','bn','bo','br','bs','ca','ce','ch','co','cr','cs','cu','cv','cy','da','de','dv','dz','ee','el','en','eo','es','et','eu','fa','ff','fi','fj','fo','fr','fy','ga','gd','gl','gn','gu','gv','ha','he','hi','ho','hr','ht','hu','hy','hz','ia','id','ie','ig','ii','ik','io','is','it','iu','ja','jv','ka','kg','ki','kj','kk','kl','km','kn','ko','kr','ks','ku','kv','kw','ky','la','lb','lg','li','ln','lo','lt','lu','lv','mg','mh','mi','mk','ml','mn','mr','ms','mt','my','na','nb','nd','ne','ng','nl','nn','no','nr','nv','ny','oc','oj','om','or','os','pa','pa-Arab','pi','pl','ps','pt','qu','rm','rn','ro','ru','rw','sa','sc','sd','se','sg','si','sk','sl','sm','sn','so','sq','sr','sr-Cyrl','sr-Latn','ss','st','su','sv','sw','ta','te','tg','th','ti','tk','tl','tn','to','tr','ts','tt','tw','ty','ug','uk','ur','uz','uz-Cyrl','uz-Latn','ve','vi','vo','wa','wo','xh','yi','yo','za','zh','zh-Hans','zh-Hant','zu',
] as const

/** Autonyms are not app-language/model-pack support claims. */
export function originalLanguageName(tag:string,displayLocale=tag):string{
 try{return new Intl.DisplayNames([displayLocale],{type:'language',fallback:'code'}).of(tag)??tag}catch{return tag}
}
const reference=(kind:Kind,id:string,field:Field)=>({kind,id,field}) as OriginalTextRef
function entries(texts:Texts){return Object.entries(texts).filter((entry):entry is [Field,string]=>typeof entry[1]==='string')}
export interface OriginalTextLanguages {
 readonly dirty:boolean
 language:(field:Field,currentText:string)=>string|undefined
 setLanguage:(field:Field,locale:string|undefined,text:string)=>void
 reset:()=>void
 resetField:(field:Field)=>void
 /** Call only after the actual domain save has succeeded. */
 save:(id:string,texts:Texts)=>Promise<boolean>
}

/** Sidecar choices are draft-only until domain save; an old annotation is
 * displayed only for the same original text. No UI language/OCR model guesses. */
export function useOriginalTextLanguages({kind,initialId,initialText={}}:{kind:Kind;initialId?:string;initialText?:Texts}):OriginalTextLanguages{
 const signature=JSON.stringify(entries(initialText).sort(([a],[b])=>a.localeCompare(b)))
 const [loaded,setLoaded]=useState<{key:string;values:Languages}>({key:'',values:{}})
 const [chosen,setChosen]=useState<Chosen>({})
 const key=JSON.stringify([kind,initialId,signature])
 useEffect(()=>{
  if(!initialId)return
  let active=true,sequence=0
  const source=JSON.parse(signature) as [Field,string][]
  if(!source.length)return
  function refresh(){
   const request=++sequence
   void Promise.all(source.map(async([field,text])=>[field,await originalTextStorage.read(reference(kind,initialId!,field),text)] as const))
    .then(items=>{if(active&&request===sequence)setLoaded({key,values:Object.fromEntries(items)})})
    .catch(()=>{if(active&&request===sequence)setLoaded({key,values:{}})})
  }
  const unsubscribe=originalTextStorage.subscribe(refresh)
  refresh()
  return()=>{active=false;unsubscribe()}
 },[kind,initialId,signature,key])
 const values=loaded.key===key?loaded.values:{}
 const initial=Object.fromEntries(JSON.parse(signature) as [Field,string][])
 const language=(field:Field,currentText:string)=>chosen[field]?.text===currentText?chosen[field]?.locale:initial[field]===currentText?values[field]:undefined
 return {
  dirty:Object.keys(chosen).length>0,
  language,
  setLanguage(field,locale,text){
   const validated=locale?canonicalLocale(locale):undefined
   if(!text.trim()||locale&&!validated)return
   setChosen(previous=>({...previous,[field]:{text,locale:validated}}))
  },
  reset:()=>setChosen({}),
  resetField:field=>setChosen(previous=>{const next={...previous};delete next[field];return next}),
  async save(id,texts){
   const writes=entries(texts).flatMap(([field,text])=>{
    if(!text.trim())return []
    if(chosen[field]?.text===text)return [originalTextStorage.set(reference(kind,id,field),text,chosen[field]?.locale)]
    // Copy exact unchanged source language only; never carry an old annotation
    // to edited text or a generated title suffix.
    if(initialId!==id&&initial[field]===text&&values[field])return [originalTextStorage.set(reference(kind,id,field),text,values[field])]
    return []
   })
   if(!writes.length)return true
   try{return (await Promise.all(writes)).every(Boolean)}catch{return false}
  },
 }
}
type LanguageField={field:Field;label:string;text:string}
const languageOptions=new Map<string,readonly SearchOption[]>()
function languageOption(value:string,locale:string):SearchOption{
 const native=originalLanguageName(value),local=originalLanguageName(value,locale)
 return {value,label:native.toLocaleLowerCase(locale)===local.toLocaleLowerCase(locale)?native:native+' · '+local,keywords:[value,native,local]}
}
function sharedLanguageOptions(locale:string):readonly SearchOption[]{
 const existing=languageOptions.get(locale)
 if(existing)return existing
 const tags=[...new Set(languageCodes.flatMap(value=>canonicalLocale(value)??[]))]
 const options=tags.map(value=>languageOption(value,locale)).sort((a,b)=>a.label.localeCompare(b.label,locale))
 languageOptions.set(locale,options)
 return options
}
export function OriginalLanguageEditor({controller,fields,disabled=false}:{controller:OriginalTextLanguages;fields:readonly LanguageField[];disabled?:boolean}){
 const {locale,t}=useLocale()
 const [expanded,setExpanded]=useState(false)
 const selected=fields.map(f=>controller.language(f.field,f.text))
 const base=expanded?sharedLanguageOptions(locale):[]
 const extra=expanded?[...new Set(selected.filter((value):value is string=>Boolean(value)&&!base.some(option=>option.value===value)))]:[]
 const options:SearchOption[]=expanded?[{value:'',label:t('sourceLanguage.unknown')},...base,...extra.map(value=>languageOption(value,locale))]:[]
 return <ExpansionItem heading={<>{t('sourceLanguage.heading')}{selected.some(Boolean)&&<Badge tone="info">{t('sourceLanguage.annotated')}</Badge>}</>} data-testid="original-language-editor" data-draft-ignore data-draft-dirty={controller.dirty||undefined}
   onToggle={event=>{if(event.target===event.currentTarget)setExpanded(event.currentTarget.open)}}>
  {expanded&&<div className={styles.fields}><small>{t('sourceLanguage.help')}</small>
   {fields.map(field=><SearchSelect testId="shared.originalLanguage.field" key={field.field} label={t('sourceLanguage.field',{field:field.label})} options={options} value={controller.language(field.field,field.text)??''} disabled={disabled||!field.text.trim()} onChange={value=>{const next=value||undefined;if(controller.language(field.field,field.text)!==next)controller.setLanguage(field.field,next,field.text)}}/>)}
  </div>}
 </ExpansionItem>
}

type SourceText={kind:Kind;id:string;field:Field;text:string;knownLocale?:string}
/** Resolve the explicit language for an exact source field; use returned lang
 * and dir=auto on the original text itself, never on an entire translated card. */
export function useOriginalTextLanguage({kind,id,field,text,knownLocale}:SourceText):string|undefined{
 const key=JSON.stringify([kind,id,field,text])
 const [loaded,setLoaded]=useState<{key:string;locale:string|undefined}>({key:'',locale:undefined})
 useEffect(()=>{
  if(!text.trim()||knownLocale)return
  let active=true,sequence=0
  function refresh(){
   const request=++sequence
   void originalTextStorage.read(reference(kind,id,field),text).then(locale=>{
    if(active&&request===sequence)setLoaded({key,locale})
   }).catch(()=>undefined)
  }
  const unsubscribe=originalTextStorage.subscribe(refresh)
  refresh()
  return()=>{active=false;unsubscribe()}
 },[kind,id,field,text,key,knownLocale])
 return knownLocale??(loaded.key===key?loaded.locale:undefined)
}

/** Show explicit source annotation only while the original is still exact. */
export function OriginalLanguageBadge(props:SourceText){
 const {t}=useLocale(),language=useOriginalTextLanguage(props)
 return language?<Badge tone="neutral">{t('sourceLanguage.badge',{language:originalLanguageName(language)})}</Badge>:null
}
