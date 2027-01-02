import {annotateCommittedMenu,type MenuTextWriter} from './sourceLanguage'
import {OriginalLanguageEditor,useOriginalTextLanguages,type OriginalTextLanguages} from '../../i18n/free-text/react'
import {ocrFailureMessage} from '../../i18n/ocrMessage'
import {useLocale} from '../../i18n/react'
import {message,renderMessage,type MessageDescriptor} from '../../i18n/message'
import type {Translate} from '../../i18n/types'
import {createTranslator,formatNumber} from '../../i18n/translate'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useQuestion} from '../../ui/QuestionDialog'
import {useEffect,useRef,useState,type FormEvent,type ReactNode,type RefObject} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {restaurantRecipes,venues,venueFailureMessage,type MenuImportSelection} from '../../infrastructure/venues/repository'
import {menuIdentity,validateRestaurantDraft,resolveRestaurantItem,calculateRestaurantNutrition,restaurantNutritionWarning,type RestaurantRecipeDraft,type RestaurantItemDraft,type StoredRestaurantRecipe,type VenueRecord} from '../../domain/venues'
import {parseMenuPages,parseMenuJson,menuDraft,menuPrompt,parserMenuWarning,MenuImportFailure,type MenuImportV1} from '../../infrastructure/menu/import'
import {normalizeQuantity,type Quantity,type BaseUnit} from '../../domain/quantities'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button,Card, ExpansionItem } from '../../ui/components'
import {IngredientFormDialog} from '../catalogue/CatalogueScreen'
import {useNotify} from '../../ui/notify'
import {useAction} from '../planning/common'
import {OcrLanguagePicker} from '../label-ocr/OcrLanguagePicker'
import {readOcrLanguagePreference} from '../label-ocr/ocrLanguagePreference'
import {initialTransform,prepareLabelImage,validateLabelPhoto} from '../../infrastructure/ocr/image-preparation'
import styles from './Map.module.css'
import {VenueEditor,type FormDraft} from './VenueEditor'
const empty=(venueId:string):RestaurantRecipeDraft=>({id:crypto.randomUUID(),sourceKind:'restaurant',venueId,title:'',servings:1,compositionReviewed:false,items:[]})
export function editableDish(d:StoredRestaurantRecipe):RestaurantRecipeDraft{
 const {createdAt,updatedAt,archivedAt,menuImportId,items,...base}=d;void createdAt;void updatedAt;void archivedAt;void menuImportId
 return {...base,items:items.map(({sourceKind,matchStatus,normalizedQty,ingredientBaseUnit,conversionFactors,ingredientNutrition,...item})=>{void sourceKind;void matchStatus;void normalizedQty;void ingredientBaseUnit;void conversionFactors;void ingredientNutrition;return item})}
}
class DishInputError extends Error{constructor(readonly description:MessageDescriptor){super(description.key)}}
function inputError(error:unknown,fallback:MessageDescriptor){return error instanceof DishInputError||error instanceof MenuImportFailure?error.description:venueFailureMessage(error)??ocrFailureMessage(error,fallback)}
const canonical=createTranslator('ru')
function numeric(raw:string):number|null{if(!raw.trim())return null;if(!/^\d+(?:[.,]\d+)?$/.test(raw.trim()))throw new DishInputError(message('restaurant.numbersInvalid'));const n=Number(raw.replace(',','.'));if(!Number.isFinite(n))throw new DishInputError(message('restaurant.numbersInvalid'));return n}
function quantity(raw:string,unit:BaseUnit):Quantity|null{const amount=numeric(raw);if(amount===null)return null;const q=normalizeQuantity({amount,unit},{baseUnit:unit});if(!q.ok||q.value.milli<=0)throw new DishInputError(message('restaurant.positiveAmount'));return q.value}
const units=(t:Translate)=><>{(['g','ml','pcs'] as const).map(unit=><option key={unit} value={unit}>{t(`recipe.unit.${unit}`)}</option>)}</>
export function restaurantNutritionSummary(n:ReturnType<typeof calculateRestaurantNutrition>,t:Translate,locale:ReturnType<typeof useLocale>['locale'],scale=1){return NUTRIENT_KEYS.map(k=>t('restaurant.nutrientValue',{name:t(`restaurant.nutrient.${k}`),value:n.perServing[k].status==='unknown'?'—':(n.perServing[k].estimated?'≈ ':'')+formatNumber(locale,n.perServing[k].known*scale,{maximumFractionDigits:3})+(n.perServing[k].status==='partial'?' + ?':'')})).join(' · ')}

type MenuTextWriters=Map<string,MenuTextWriter>
function MenuItemLanguage({item,text,disabled,writers,dirtyFields,renderName}:{item:RestaurantItemDraft;text:string;disabled:boolean;writers:RefObject<MenuTextWriters>;dirtyFields?:RefObject<Map<string,boolean>>;renderName?:(language?:string)=>ReactNode}){
 const {t}=useLocale(),source=useOriginalTextLanguages({kind:'menu',initialId:item.id,initialText:{name:item.ingredientName}})
 useEffect(()=>{
  const save:MenuTextWriter=async draft=>{const row=draft.items.find(row=>row.id===item.id);return row?source.save(row.id,{name:row.ingredientName}):true}
  const map=writers.current,dirty=dirtyFields?.current
  map.set(item.id,save);dirty?.set(item.id,source.dirty);return()=>{if(map.get(item.id)===save){map.delete(item.id);dirty?.delete(item.id)}}
 },[item.id,source,writers,dirtyFields])
 return <>{renderName?renderName(source.language('name',text.trim())):<small lang={source.language('name',text.trim())} dir="auto">{text}</small>}<OriginalLanguageEditor controller={source} fields={[{field:'name',label:text.trim()||t('restaurant.composition'),text:text.trim()}]} disabled={disabled}/></>
}
const menuTexts=(draft:RestaurantRecipeDraft)=>({title:draft.title,notes:draft.description})
async function saveMenuLanguages(source:OriginalTextLanguages,writers:MenuTextWriters,draft:RestaurantRecipeDraft){
 return (await Promise.all([source.save(draft.id,menuTexts(draft)),...[...writers.values()].map(save=>save(draft))])).every(Boolean)
}
function MenuReviewLanguageContent({row,disabled,writers}:{row:ReviewRow;disabled:boolean;writers:RefObject<MenuTextWriters>}){
 const {t}=useLocale(),id=row.draft.id,source=useOriginalTextLanguages({kind:'menu',initialId:row.action==='update'?row.existing?.id:undefined,initialText:menuTexts(row.draft)}),items=useRef<MenuTextWriters>(new Map())
 useEffect(()=>{const map=writers.current,save:MenuTextWriter=draft=>saveMenuLanguages(source,items.current,draft);map.set(id,save);return()=>{if(map.get(id)===save)map.delete(id)}},[id,source,writers])
 return <><OriginalLanguageEditor controller={source} fields={[{field:'title',label:t('restaurant.dishName'),text:row.draft.title},...(row.draft.description?[{field:'notes' as const,label:t('restaurant.description'),text:row.draft.description}]:[])]} disabled={disabled}/>{row.draft.items.map(item=><MenuItemLanguage key={item.id} item={item} text={item.ingredientName} disabled={disabled} writers={items}/>)}</>
}
function MenuReviewLanguage(props:{row:ReviewRow;disabled:boolean;writers:RefObject<MenuTextWriters>}){
 const {t}=useLocale(),[opened,setOpened]=useState(false)
 return <ExpansionItem data-testid="map.menuDialog.heading" heading={t('sourceLanguage.heading')} onToggle={e=>{if(e.currentTarget.open)setOpened(true)}}>{opened&&<MenuReviewLanguageContent {...props}/>}</ExpansionItem>
}
export function DishEditor({initial,onCancel,onApply,onSave,afterSave,label,chooseVenue=false,returnFocusRef}:{initial:RestaurantRecipeDraft;onCancel:()=>void;onApply?:(draft:RestaurantRecipeDraft)=>void;onSave?:(draft:RestaurantRecipeDraft)=>Promise<StoredRestaurantRecipe>;afterSave?:(saved:StoredRestaurantRecipe)=>void;label?:string;chooseVenue?:boolean;returnFocusRef?:RefObject<HTMLElement|null>}){
 const {t,locale}=useLocale()
 const places=useLiveQuery(()=>chooseVenue?venues.list():Promise.resolve([]),[chooseVenue],[])
 const [venueId,setVenueId]=useState(initial.venueId),[venueError,setVenueError]=useState(false),[newVenue,setNewVenue]=useState<FormDraft>(),[committedVenue,setCommittedVenue]=useState<VenueRecord>()
 const venuePlus=useRef<HTMLElement|null>(null)
 if(committedVenue&&places.some(v=>v.id===committedVenue.id))setCommittedVenue(undefined)
 const eligibleVenues=[...places,...(committedVenue&&!places.some(v=>v.id===committedVenue.id)?[committedVenue]:[])].filter(v=>v.kind!=='grocery')
 const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),[rows,setRows]=useState<RestaurantItemDraft[]>(()=>[...initial.items]),[preview,setPreview]=useState<ReturnType<typeof calculateRestaurantNutrition>>(),[createFor,setCreateFor]=useState<string>(),plus=useRef<HTMLElement|null>(null)
 const ask=useQuestion(),a=useAction(error=>inputError(error,message('notice.saveFailed'))),formRef=useRef<HTMLFormElement>(null)
 const notify=useNotify(),source=useOriginalTextLanguages({kind:'menu',initialId:initial.id,initialText:menuTexts(initial)}),writers=useRef<MenuTextWriters>(new Map()),dirtyFields=useRef(new Map<string,boolean>())
 const [titleText,setTitleText]=useState(initial.title),[noteText,setNoteText]=useState(initial.description??''),[itemTexts,setItemTexts]=useState<Record<string,string>>({})
 const options=[{value:'',label:t('restaurant.unmatched')},...ingredients.map(i=>({value:i.id,label:i.name,keywords:i.aliases}))]
 async function removeRow(row:RestaurantItemDraft,trigger:HTMLButtonElement){
  const form=formRef.current;if(!form||a.busy)return
  // Names and quantities are uncontrolled until explicit Save. Read the
  // actual current controls, not the initial draft, before losing a row.
  const data=new FormData(form)
  const populated=Boolean(row.ingredientId||String(data.get('name-'+row.id)??'').trim()||String(data.get('amount-'+row.id)??'').trim()||data.get('unit-'+row.id)!=='g')
  if(populated&&!await ask({title:message('restaurant.removeIngredientTitle'),message:message('restaurant.removeIngredientBody'),confirmLabel:message('restaurant.removeRow'),cancelLabel:message('restaurant.keepRow')}))return
  if(formRef.current!==form||!trigger.isConnected||a.busy)return
  setRows(old=>old.filter(x=>x.id!==row.id));setPreview(undefined)
 }
 function read(form:HTMLFormElement):RestaurantRecipeDraft{
  const data=new FormData(form),get=(key:string)=>String(data.get(key)??''),portion=quantity(get('portion'),get('portionUnit') as BaseUnit),price=numeric(get('price')),currency=get('currency').trim().toUpperCase()
  const manual:Partial<Record<typeof NUTRIENT_KEYS[number],number|null>>={}
  for(const key of NUTRIENT_KEYS){if(data.has('reset-'+key))continue;const v=numeric(get('manual-'+key));if(v!==null||initial.nutritionOverrides?.[key]===null)manual[key]=v}
  const printed=Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,numeric(get('printed-'+key))])) as Record<typeof NUTRIENT_KEYS[number],number|null>
  const basis=get('basis')
  if(Object.values(printed).some(v=>v!==null)&&!basis)throw new DishInputError(message('restaurant.chooseBasis'))
  const items=rows.map(row=>{const amount=quantity(get('amount-'+row.id),get('unit-'+row.id) as BaseUnit),name=get('name-'+row.id).trim()
   const same=row.amount?.milli===amount?.milli&&row.amount?.unit===amount?.unit
   return {...row,ingredientName:name,ingredientSource:name===row.ingredientName?row.ingredientSource:'manual' as const,amount,amountSource:!amount?'unknown' as const:same?row.amountSource:'manual' as const}
  })
  const {portion:oldPortion,menuPrice,menuNutrition,nutritionOverrides,menuCategory,description,variant,...base}=initial;void oldPortion;void menuPrice;void menuNutrition;void nutritionOverrides;void menuCategory;void description;void variant
  if(chooseVenue&&!eligibleVenues.some(v=>v.id===venueId)){setVenueError(true);throw new DishInputError(message('restaurant.chooseVenue'))}
  return validateRestaurantDraft({...base,venueId,title:get('title').trim(),items,compositionReviewed:data.has('reviewed'),...(get('category').trim()?{menuCategory:get('category').trim()}:{}),...(get('description').trim()?{description:get('description').trim()}:{}),...(get('variant').trim()?{variant:get('variant').trim()}:{}),...(portion?{portion}:{}),...(price===null?{}:{menuPrice:{amount:price,currency:currency||null}}),...(basis&&Object.values(printed).some(v=>v!==null)?{menuNutrition:{...printed,basis:basis as 'perServing'|'per100g'|'per100ml',source:'printed'}}:{}),...(Object.keys(manual).length?{nutritionOverrides:manual}:{})})
 }
 function check(form:HTMLFormElement){const draft=read(form),items=draft.items.map(row=>resolveRestaurantItem(row,ingredients.find(i=>i.id===row.ingredientId))),n=calculateRestaurantNutrition({...draft,items});setPreview(n);return draft}
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();try{const d=check(e.currentTarget);if(onApply)onApply(d);else if(onSave)void a.run(async()=>{const saved=await onSave(d);if(!await saveMenuLanguages(source,writers.current,d))notify(message('sourceLanguage.saveFailed'),'error');afterSave?.(saved)},message('restaurant.dishSaved'))}catch(error){a.fail(inputError(error,message('restaurant.checkDish')));setPreview(undefined)}}
 return <EntityDialogShell testId="restaurant.dish.editor" title={t('restaurant.dishTitle')} onCancel={onCancel} returnFocusRef={returnFocusRef} dirtyOnClose={()=>source.dirty||[...dirtyFields.current.values()].some(Boolean)?true:undefined} operation={{status:a.busy?'running':'draft'}}>{close=><>
  <form ref={formRef} className={styles.form} noValidate onSubmit={submit}>
   {chooseVenue&&<SearchSelect testId="restaurant-dish-venue" required label={t('restaurant.venue')} value={venueId} options={eligibleVenues.map(v=>({value:v.id,label:v.name}))} onChange={id=>{setVenueId(id);setVenueError(false)}} error={venueError?t('restaurant.chooseVenue'):undefined} disabled={a.busy} onCreate={trigger=>{venuePlus.current=trigger;setNewVenue({id:crypto.randomUUID(),source:'manual',favorite:false,kind:'restaurant'})}} createLabel={t('map.addVenue')} createTestId="restaurant-dish-create-venue"/>}
   <FloatingLabel caption={<>{t('restaurant.dishName')}</>}><input data-testid="restaurant.dish.name" name="title" required value={titleText} onChange={e=>setTitleText(e.target.value)} lang={source.language('title',titleText.trim())} dir="auto"/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.menuCategory')}</>}><input data-testid="map.menuDialog.menuCategory" name="category" defaultValue={initial.menuCategory??''}/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.variant')}</>}><input data-testid="map.menuDialog.variant" name="variant" defaultValue={initial.variant??''}/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.description')}</>}><textarea data-testid="map.menuDialog.description" name="description" value={noteText} onChange={e=>setNoteText(e.target.value)} lang={source.language('notes',noteText.trim())} dir="auto"/></FloatingLabel>
   {onSave&&<OriginalLanguageEditor controller={source} fields={[{field:'title',label:t('restaurant.dishName'),text:titleText.trim()},...(noteText.trim()?[{field:'notes' as const,label:t('restaurant.description'),text:noteText.trim()}]:[])]} disabled={a.busy}/>}
   <div className={styles.coords}><FloatingLabel caption={<>{t('restaurant.portionYield')}</>}><input data-testid="restaurant.dish.portion" name="portion" inputMode="decimal" defaultValue={initial.portion?initial.portion.milli/1000:''}/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.unit')}</>}><select data-testid="restaurant.dish.portionUnit" name="portionUnit" defaultValue={initial.portion?.unit??'g'}>{units(t)}</select></FloatingLabel></div>
   <div className={styles.coords}><FloatingLabel caption={<>{t('restaurant.price')}</>}><input data-testid="map.menuDialog.price" name="price" inputMode="decimal" defaultValue={initial.menuPrice?.amount??''}/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.currency')}</>}><input data-testid="map.menuDialog.currency" name="currency" maxLength={3} defaultValue={initial.menuPrice?.currency??''}/></FloatingLabel></div>
   <h3>{t('restaurant.composition')}</h3>{rows.map((r,index)=><Card key={r.id} variant="outlined" className={styles.card}>
    {onSave?<MenuItemLanguage item={r} text={itemTexts[r.id]??r.ingredientName} disabled={a.busy} writers={writers} dirtyFields={dirtyFields} renderName={language=><FloatingLabel caption={<>{t('restaurant.originalIngredient',{count:index+1})}</>}><input data-testid="restaurant.dish.originalIngredientEdit" name={'name-'+r.id} defaultValue={r.ingredientName} dir="auto" lang={language} onChange={e=>setItemTexts(old=>({...old,[r.id]:e.target.value}))}/></FloatingLabel>}/>:<FloatingLabel caption={<>{t('restaurant.originalIngredient',{count:index+1})}</>}><input data-testid="restaurant.dish.originalIngredientRead" name={'name-'+r.id} defaultValue={r.ingredientName} dir="auto"/></FloatingLabel>}
    <SearchSelect testId="restaurant.dish.ingredient" label={t('restaurant.catalogueRow',{count:index+1})} options={options} value={r.ingredientId??''} onChange={id=>setRows(old=>old.map(x=>x.id===r.id?{...x,ingredientId:id||undefined}:x))} onCreate={trigger=>{plus.current=trigger;setCreateFor(r.id)}} createLabel={t('restaurant.addIngredient')} createTestId="restaurant.dish.createIngredient"/>
    <div className={styles.coords}><FloatingLabel caption={<>{t('restaurant.quantity')}</>}><input data-testid="map.menuDialog.quantity" name={'amount-'+r.id} inputMode="decimal" defaultValue={r.amount?r.amount.milli/1000:''}/></FloatingLabel><FloatingLabel caption={<>{t('restaurant.unit')}</>}><select data-testid="restaurant.dish.ingredientUnit" name={'unit-'+r.id} defaultValue={r.amount?.unit??'g'}>{units(t)}</select></FloatingLabel></div>
    <small>{t('restaurant.sources',{ingredient:t(`restaurant.source.${r.ingredientSource}`),amount:t(`restaurant.source.${r.amountSource}`)})}</small><Button data-testid="map.menuDialog.removeRow" variant="text" disabled={a.busy} onClick={event=>void removeRow(r,event.currentTarget)}>{t('restaurant.removeRow')}</Button>
   </Card>)}
   <Button data-testid="map.menuDialog.addIngredient" variant="tonal" icon="add" onClick={()=>setRows(old=>[...old,{id:crypto.randomUUID(),ingredientName:'',amount:null,ingredientSource:'manual',amountSource:'unknown'}])}>{t('restaurant.addIngredient')}</Button>
   <label><input data-testid="map.menuDialog.reviewedComposition" type="checkbox" name="reviewed" defaultChecked={initial.compositionReviewed}/> {t('restaurant.reviewedComposition')}</label>
   <ExpansionItem data-testid="restaurant.dish.printedNutrition" heading={<>{t('restaurant.menuNutrition')}</>}><small>{t('restaurant.menuNutritionInfo')}</small><FloatingLabel caption={<>{t('restaurant.basis')}</>}><select data-testid="map.menuDialog.basis" name="basis" defaultValue={initial.menuNutrition?.basis??''}><option value="">{t('restaurant.noBasis')}</option><option value="perServing">{t('restaurant.perServing')}</option><option value="per100g">{t('restaurant.per100g')}</option><option value="per100ml">{t('restaurant.per100ml')}</option></select></FloatingLabel>
    {NUTRIENT_KEYS.map(k=><FloatingLabel key={k} caption={<>{t(`restaurant.nutrient.${k}`)}</>}><input data-testid="restaurant.dish.printedNutrient" data-inspector-variant={k} name={'printed-'+k} inputMode="decimal" defaultValue={initial.menuNutrition?.[k]??''}/></FloatingLabel>)}</ExpansionItem>
   <ExpansionItem data-testid="restaurant.dish.manualNutrition" heading={<>{t('restaurant.manualNutrition')}</>}>{NUTRIENT_KEYS.map(k=><div key={k}><FloatingLabel caption={t(`restaurant.nutrient.${k}`)}><input data-testid="restaurant.dish.manualNutrient" data-inspector-variant={k} name={'manual-'+k} inputMode="decimal" defaultValue={initial.nutritionOverrides?.[k]??''}/></FloatingLabel>{Object.hasOwn(initial.nutritionOverrides??{},k)&&<label><input data-testid="map.menuDialog.resetAdjustment" type="checkbox" name={'reset-'+k}/> {t('restaurant.resetAdjustment')}</label>}</div>)}</ExpansionItem>
   <Button data-testid="map.menuDialog.checkNutrition" variant="tonal" onClick={()=>{try{if(formRef.current)check(formRef.current)}catch(e){a.fail(inputError(e,message('restaurant.checkComposition')));setPreview(undefined)}}}>{t('restaurant.checkNutrition')}</Button>{preview&&<p role="status">{restaurantNutritionSummary(preview,t,locale)}{preview.warnings.length?' · '+preview.warnings.map(w=>renderMessage(t,restaurantNutritionWarning(w)??w)).join(' '):''}</p>}
   <div className={styles.actions}><Button data-testid="restaurant.dish.save" type="submit" disabled={a.busy}>{label??t('restaurant.saveDish')}</Button><Button data-testid="restaurant.dish.cancel" variant="text" onClick={close}>{t('common.cancel')}</Button></div>
  </form>{newVenue&&<VenueEditor draft={newVenue} editing={false} restaurantOnly returnFocusRef={venuePlus} onCancel={()=>setNewVenue(undefined)} onSaved={saved=>{setCommittedVenue(saved);setVenueId(saved.id);setVenueError(false);setNewVenue(undefined)}}/>}{createFor&&<IngredientFormDialog returnFocusRef={plus} cancel={()=>setCreateFor(undefined)} onSaved={ingredient=>{setRows(old=>old.map(x=>x.id===createFor?{...x,ingredientId:ingredient.id}:x));setCreateFor(undefined)}}/>}</>}</EntityDialogShell>
}
type ReviewRow={draft:RestaurantRecipeDraft;action:MenuImportSelection['action'];existing?:StoredRestaurantRecipe;included:boolean;manualAdded?:boolean;warnings:string[];raw?:string}
export function MenuImportDialog({venue,onCancel,onSaved}:{venue:VenueRecord;onCancel:()=>void;onSaved:()=>void}){
 const {t,locale}=useLocale()
 const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),existing=useLiveQuery(()=>restaurantRecipes.list(venue.id,true),[venue.id],[])
 const [mode,setMode]=useState<'text'|'chatgpt'|'ocr'>('text'),[raw,setRaw]=useState(''),[rows,setRows]=useState<ReviewRow[]>([]),[unparsed,setUnparsed]=useState<string[]>([]),[editing,setEditing]=useState<number>(),[sourceHash,setSourceHash]=useState(''),[files,setFiles]=useState<File[]>([]),[languages,setLanguages]=useState(readOcrLanguagePreference),[progress,setProgress]=useState<{page:number;total:number}>(),[working,setWorking]=useState(false),[retainRaw,setRetainRaw]=useState(false),[reviewedRaw,setReviewedRaw]=useState('')
 const ask=useQuestion(),a=useAction(error=>inputError(error,message('notice.saveFailed'))),notify=useNotify(),abort=useRef<AbortController|null>(null),request=useRef(crypto.randomUUID()),reviewLock=useRef(false),reviewGeneration=useRef(0)
 const reviewWriters=useRef(new Map<string,MenuTextWriter>()),rawSource=useOriginalTextLanguages({kind:'menu',initialText:{text:reviewedRaw}})
 useEffect(()=>()=>{abort.current?.abort();reviewGeneration.current++},[])
 async function review(data:MenuImportV1,source:string){
  const generation=++reviewGeneration.current
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))
  if(generation!==reviewGeneration.current)return
  request.current=crypto.randomUUID();setReviewedRaw(source);setSourceHash([...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join(''));setUnparsed(data.unparsedLines)
  setRows(data.items.map(item=>{const draft=menuDraft(item,venue.id,data.currency,ingredients),match=existing.find(r=>menuIdentity(r)===menuIdentity(draft));return {draft:match?{...draft,id:match.id}:draft,action:match?'keep':'create',existing:match,included:true,warnings:item.warnings,raw:item.rawText??undefined}}))
 }
 async function parse(){if(reviewLock.current||working)return;if(rows.length){notify(message('restaurant.finishDraft'),'info');return}reviewLock.current=true;setWorking(true);try{await review(mode==='chatgpt'?parseMenuJson(raw):parseMenuPages([raw]),raw)}catch(e){a.fail(inputError(e,message('restaurant.importFailed')))}finally{reviewLock.current=false;setWorking(false)}}
 async function recognize(){
  if(!files.length||working||rows.length)return
  const c=new AbortController();abort.current=c;setWorking(true)
  try{const texts:string[]=[];const {recognizeLabelImages}=await import('../../infrastructure/ocr/recognition')
   for(const [index,file] of files.entries()){setProgress({page:index+1,total:files.length});const image=await prepareLabelImage(file,initialTransform());if(c.signal.aborted)return;const result=await recognizeLabelImages([image],()=>{},c.signal,languages);texts.push(result[0]??'')}
   if(!c.signal.aborted){setRaw(texts.join('\n\n'));await review(parseMenuPages(texts),texts.join('\n\n'))}
  }catch(e){if(!c.signal.aborted)a.fail(inputError(e,message('restaurant.recognizeFailed')))}finally{if(abort.current===c){abort.current=null;setWorking(false);setProgress(undefined)}}
 }
 function commit(){
  const selections=rows.filter(r=>r.included).map(({draft,action,existing})=>({draft,action,...(action==='create'?{}:{expectedUpdatedAt:existing?.updatedAt})}))
  if(!selections.length){a.fail(message('restaurant.chooseDishes'));return}
  void a.run(async()=>{const outcome=await restaurantRecipes.commitImportWithOutcome({id:request.current,venueId:venue.id,requestKey:request.current,method:mode,sourceHash,selections,warnings:[...rows.filter(r=>r.included).flatMap(r=>r.warnings),...unparsed.map(line=>canonical('venue.menu.unparsedLine',{line}))].slice(0,299).map(w=>w.slice(0,4000)).concat(unparsed.length>0?[canonical('venue.menu.unparsedCount',{value:String(unparsed.length)})]:[]),...(retainRaw?{rawText:reviewedRaw}: {})});if(!await annotateCommittedMenu(outcome,reviewWriters.current,rawSource.save))notify(message('sourceLanguage.saveFailed'),'error');onSaved()},message('restaurant.menuSaved'))
 }
 return <EntityDialogShell testId="restaurant.menu.import" title={t('restaurant.importTitle')} onCancel={()=>{abort.current?.abort();reviewGeneration.current++;onCancel()}} dirtyOnClose={rows.length>0||raw.length>0||files.length>0?true:undefined} operation={{status:working||a.busy?'running':'draft',onSuspend:()=>abort.current?.abort()}}>{close=><section className={styles.form}>
  <p>{t('restaurant.privacy')}</p>
  {!rows.length&&<><div className={styles.actions}>{(['text','ocr','chatgpt'] as const).map(m=><Button data-testid="map.menuDialog.chatgpt" key={m} variant={mode===m?'primary':'tonal'} onClick={()=>setMode(m)} disabled={working}>{m==='text'?t('restaurant.text'):m==='ocr'?t('restaurant.photo'):t('restaurant.chatgpt')}</Button>)}</div>
  {mode==='chatgpt'&&<Button data-testid="map.menuDialog.copyPrompt" variant="tonal" onClick={()=>void navigator.clipboard.writeText(menuPrompt(t)).then(()=>notify(message('restaurant.promptCopied'))).catch(()=>a.fail(message('restaurant.copyFailed')))}>{t('restaurant.copyPrompt')}</Button>}
  {mode==='ocr'?<><OcrLanguagePicker languages={languages} onChange={setLanguages} disabled={working}/><label>{t('restaurant.menuPhoto')}<input data-testid="map.menuDialog.menuPhoto" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={working} onChange={e=>{try{const selected=Array.from(e.target.files??[]);if(selected.length>20)throw new DishInputError(message('restaurant.pageLimit'));selected.forEach(validateLabelPhoto);setFiles(selected)}catch(error){a.fail(inputError(error,message('restaurant.photoFailed')))}}}/></label><Button data-testid="map.menuDialog.recognize" disabled={working||!files.length} onClick={()=>void recognize()}>{t('restaurant.recognize')}</Button>{working&&<><progress data-testid="restaurant-menu-progress" aria-label={t('restaurant.recognition')}/><span>{progress&&t('restaurant.pageProgress',progress)}</span><Button data-testid="map.menuDialog.cancelRecognition" variant="text" onClick={()=>abort.current?.abort()}>{t('restaurant.cancelRecognition')}</Button></>}</>:<><FloatingLabel caption={<>{mode==='chatgpt'?t('restaurant.menuJson'):t('restaurant.menuText')}</>}><textarea data-testid="restaurant.menu.rawText" value={raw} disabled={working} onChange={e=>setRaw(e.target.value)} rows={7}/></FloatingLabel><Button data-testid="map.menuDialog.preview" disabled={working} onClick={()=>void parse()}>{t('restaurant.preview')}</Button></>}</>}
  {rows.length>0&&<><p>{t('restaurant.reviewInfo')}</p><Button data-testid="map.menuDialog.restartReview" variant="text" disabled={a.busy||working} onClick={async()=>{if(await ask({title:message('restaurant.restartTitle'),message:message('restaurant.restartBody'),confirmLabel:message('restaurant.restart'),cancelLabel:message('restaurant.continueReview')})){setRows([]);setUnparsed([]);setSourceHash('');setReviewedRaw('');setRetainRaw(false);rawSource.reset()}}}>{t('restaurant.restartReview')}</Button>{rows.map((row,index)=><Card key={index} variant="outlined" className={styles.card}><label><input data-testid="restaurant.menu.includeDish" type="checkbox" checked={row.included} onChange={e=>setRows(old=>old.map((r,i)=>i===index?{...r,included:e.target.checked}:r))}/> {row.draft.title}</label>
    {row.existing&&<FloatingLabel caption={<>{t('restaurant.match')}</>}><select data-testid="map.menuDialog.match" value={row.action} onChange={e=>{const action=e.target.value as ReviewRow['action'];setRows(old=>old.map((r,i)=>i===index?{...r,action,draft:action==='create'?{...r.draft,id:crypto.randomUUID(),variant:t('venue.menu.newVariant')}:{...r.draft,id:r.existing!.id}}:r))}}><option value="keep">{t('restaurant.keep')}</option><option value="update">{t('restaurant.update')}</option><option value="create">{t('restaurant.createVariant')}</option></select></FloatingLabel>}
    {row.action!=='keep'&&row.included&&<MenuReviewLanguage row={row} disabled={a.busy} writers={reviewWriters}/>}
    <small>{(()=>{try{const d=row.action==='keep'&&row.existing?editableDish(row.existing):row.draft;return restaurantNutritionSummary(calculateRestaurantNutrition({...d,items:d.items.map(i=>resolveRestaurantItem(i,ingredients.find(x=>x.id===i.ingredientId)))}),t,locale)}catch{return t('restaurant.checkComposition')}})()}</small><Button data-testid="map.menuDialog.editDraft" variant="tonal" icon="edit" disabled={row.action==='keep'} onClick={()=>setEditing(index)}>{t('restaurant.editDraft')}</Button>{row.action==='keep'&&<small>{t('restaurant.editMatchInfo')}</small>}{row.warnings.map((w,i)=><small key={i}>{row.manualAdded?t('restaurant.manuallyAdded'):mode==='chatgpt'?w:renderMessage(t,parserMenuWarning(w)??w)}</small>)}{row.raw&&<small>{row.raw}</small>}
   </Card>)}<label><input data-testid="map.menuDialog.retainRaw" type="checkbox" checked={retainRaw} onChange={e=>setRetainRaw(e.target.checked)}/> {t('restaurant.retainRaw')}</label>{retainRaw&&<OriginalLanguageEditor controller={rawSource} fields={[{field:'text',label:t('restaurant.menuText'),text:reviewedRaw}]} disabled={a.busy}/>}<Button data-testid="map.menuDialog.addMissing" variant="tonal" onClick={()=>setRows(old=>[...old,{draft:empty(venue.id),action:'create',included:true,manualAdded:true,warnings:[canonical('restaurant.manuallyAdded')]}])}>{t('restaurant.addMissing')}</Button><Button data-testid="map.menuDialog.confirmDishes" icon="check" disabled={a.busy} onClick={commit}>{t('restaurant.confirmDishes')}</Button></>}
  {unparsed.length>0&&<ExpansionItem data-testid="map.menuDialog.unparsed" heading={<>{t('restaurant.unparsed',{count:unparsed.length})}</>}><ul>{unparsed.map((line,i)=><li key={i}>{line}</li>)}</ul></ExpansionItem>}
  <Button data-testid="restaurant.menu.cancel" variant="text" onClick={close}>{t('common.cancel')}</Button>
  {editing!==undefined&&rows[editing]&&<DishEditor initial={rows[editing]!.draft} label={t('restaurant.applyDraft')} onCancel={()=>setEditing(undefined)} onApply={draft=>{setRows(old=>old.map((r,i)=>i===editing?{...r,draft}:r));setEditing(undefined)}}/>}
 </section>}</EntityDialogShell>
}
export function RestaurantRecipeDialog({venue,initial,onSaved,onCancel,returnFocusRef}:{venue?:VenueRecord;initial?:StoredRestaurantRecipe;onSaved:(saved:StoredRestaurantRecipe)=>void;onCancel:()=>void;returnFocusRef?:RefObject<HTMLElement|null>}){
 const [draft]=useState(()=>initial?editableDish(initial):empty(venue?.id??''))
 return <DishEditor initial={draft} chooseVenue={!venue&&!initial} returnFocusRef={returnFocusRef} onCancel={onCancel} onSave={d=>restaurantRecipes.save(d,initial?.updatedAt)} afterSave={onSaved}/>
}
