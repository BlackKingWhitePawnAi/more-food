import { FloatingLabel } from '../../ui/FloatingLabel'
import {useQuestion} from '../../ui/QuestionDialog'
import {useEffect,useRef,useState,type FormEvent} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {restaurantRecipes,type MenuImportSelection} from '../../infrastructure/venues/repository'
import {menuIdentity,validateRestaurantDraft,resolveRestaurantItem,calculateRestaurantNutrition,type RestaurantRecipeDraft,type RestaurantItemDraft,type StoredRestaurantRecipe,type VenueRecord} from '../../domain/venues'
import {parseMenuPages,parseMenuJson,menuDraft,MENU_PROMPT,type MenuImportV1} from '../../infrastructure/menu/import'
import {normalizeQuantity,type Quantity,type BaseUnit} from '../../domain/quantities'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button,Card, ExpansionItem } from '../../ui/components'
import {IngredientFormDialog} from '../catalogue/CatalogueScreen'
import {useNotify} from '../../ui/notify'
import {useAction,fmt} from '../planning/common'
import {OcrLanguagePicker} from '../label-ocr/OcrLanguagePicker'
import {readOcrLanguagePreference} from '../label-ocr/ocrLanguagePreference'
import {initialTransform,prepareLabelImage,validateLabelPhoto} from '../../infrastructure/ocr/image-preparation'
import styles from './Map.module.css'
const empty=(venueId:string):RestaurantRecipeDraft=>({id:crypto.randomUUID(),sourceKind:'restaurant',venueId,title:'',servings:1,compositionReviewed:false,items:[]})
export function editableDish(d:StoredRestaurantRecipe):RestaurantRecipeDraft{
 const {createdAt,updatedAt,archivedAt,menuImportId,items,...base}=d;void createdAt;void updatedAt;void archivedAt;void menuImportId
 return {...base,items:items.map(({sourceKind,matchStatus,normalizedQty,ingredientBaseUnit,conversionFactors,ingredientNutrition,...item})=>{void sourceKind;void matchStatus;void normalizedQty;void ingredientBaseUnit;void conversionFactors;void ingredientNutrition;return item})}
}
function numeric(raw:string):number|null{if(!raw.trim())return null;if(!/^\d+(?:[.,]\d+)?$/.test(raw.trim()))throw new Error('Проверьте числа.');const n=Number(raw.replace(',','.'));if(!Number.isFinite(n))throw new Error('Проверьте числа.');return n}
function quantity(raw:string,unit:BaseUnit):Quantity|null{const amount=numeric(raw);if(amount===null)return null;const q=normalizeQuantity({amount,unit},{baseUnit:unit});if(!q.ok||q.value.milli<=0)throw new Error('Количество должно быть положительным.');return q.value}
const units=<><option value="g">г</option><option value="ml">мл</option><option value="pcs">шт.</option></>
const labels={kcal:'ккал',proteinG:'Белки',fatG:'Жиры',carbsG:'Углеводы'}
function summary(n:ReturnType<typeof calculateRestaurantNutrition>){return NUTRIENT_KEYS.map(k=>labels[k]+': '+(n.perServing[k].status==='unknown'?'—':(n.perServing[k].estimated?'≈ ':'')+fmt(n.perServing[k].known)+(n.perServing[k].status==='partial'?' + ?':''))).join(' · ')}
export function DishEditor({initial,onCancel,onApply,onSave,label='Сохранить блюдо'}:{initial:RestaurantRecipeDraft;onCancel:()=>void;onApply?:(draft:RestaurantRecipeDraft)=>void;onSave?:(draft:RestaurantRecipeDraft)=>Promise<void>;label?:string}){
 const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),[rows,setRows]=useState<RestaurantItemDraft[]>(()=>[...initial.items]),[preview,setPreview]=useState(''),[createFor,setCreateFor]=useState<string>(),plus=useRef<HTMLElement|null>(null)
 const ask=useQuestion(),a=useAction(),formRef=useRef<HTMLFormElement>(null)
 const options=[{value:'',label:'Не сопоставлено'},...ingredients.map(i=>({value:i.id,label:i.name,keywords:i.aliases}))]
 async function removeRow(row:RestaurantItemDraft,trigger:HTMLButtonElement){
  const form=formRef.current;if(!form||a.busy)return
  // Names and quantities are uncontrolled until explicit Save. Read the
  // actual current controls, not the initial draft, before losing a row.
  const data=new FormData(form)
  const populated=Boolean(row.ingredientId||String(data.get('name-'+row.id)??'').trim()||String(data.get('amount-'+row.id)??'').trim()||data.get('unit-'+row.id)!=='g')
  if(populated&&!await ask({title:'Убрать ингредиент?',message:'Несохранённые данные этой строки будут удалены из черновика блюда.',confirmLabel:'Убрать строку',cancelLabel:'Оставить строку'}))return
  if(formRef.current!==form||!trigger.isConnected||a.busy)return
  setRows(old=>old.filter(x=>x.id!==row.id));setPreview('')
 }
 function read(form:HTMLFormElement):RestaurantRecipeDraft{
  const data=new FormData(form),get=(key:string)=>String(data.get(key)??''),portion=quantity(get('portion'),get('portionUnit') as BaseUnit),price=numeric(get('price')),currency=get('currency').trim().toUpperCase()
  const manual:Partial<Record<typeof NUTRIENT_KEYS[number],number|null>>={}
  for(const key of NUTRIENT_KEYS){if(data.has('reset-'+key))continue;const v=numeric(get('manual-'+key));if(v!==null||initial.nutritionOverrides?.[key]===null)manual[key]=v}
  const printed=Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,numeric(get('printed-'+key))])) as Record<typeof NUTRIENT_KEYS[number],number|null>
  const basis=get('basis')
  if(Object.values(printed).some(v=>v!==null)&&!basis)throw new Error('Выберите базу КБЖУ меню.')
  const items=rows.map(row=>{const amount=quantity(get('amount-'+row.id),get('unit-'+row.id) as BaseUnit),name=get('name-'+row.id).trim()
   const same=row.amount?.milli===amount?.milli&&row.amount?.unit===amount?.unit
   return {...row,ingredientName:name,ingredientSource:name===row.ingredientName?row.ingredientSource:'manual' as const,amount,amountSource:!amount?'unknown' as const:same?row.amountSource:'manual' as const}
  })
  const {portion:oldPortion,menuPrice,menuNutrition,nutritionOverrides,menuCategory,description,variant,...base}=initial;void oldPortion;void menuPrice;void menuNutrition;void nutritionOverrides;void menuCategory;void description;void variant
  return validateRestaurantDraft({...base,title:get('title').trim(),items,compositionReviewed:data.has('reviewed'),...(get('category').trim()?{menuCategory:get('category').trim()}:{}),...(get('description').trim()?{description:get('description').trim()}:{}),...(get('variant').trim()?{variant:get('variant').trim()}:{}),...(portion?{portion}:{}),...(price===null?{}:{menuPrice:{amount:price,currency:currency||null}}),...(basis&&Object.values(printed).some(v=>v!==null)?{menuNutrition:{...printed,basis:basis as 'perServing'|'per100g'|'per100ml',source:'printed'}}:{}),...(Object.keys(manual).length?{nutritionOverrides:manual}:{})})
 }
 function check(form:HTMLFormElement){const draft=read(form),items=draft.items.map(row=>resolveRestaurantItem(row,ingredients.find(i=>i.id===row.ingredientId))),n=calculateRestaurantNutrition({...draft,items});setPreview(summary(n)+(n.warnings.length?' · '+n.warnings.join(' '):''));return draft}
 function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();try{const d=check(e.currentTarget);if(onApply)onApply(d);else if(onSave)void a.run(()=>onSave(d),'Блюдо сохранено.')}catch(error){a.fail(error instanceof Error?error.message:'Проверьте блюдо.');setPreview('')}}
 return <EntityDialogShell title="Карточка ресторанного блюда" onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>{close=><>
  <form ref={formRef} className={styles.form} noValidate onSubmit={submit}>
   <FloatingLabel caption={<> Название блюда </>}><input name="title" required defaultValue={initial.title}/></FloatingLabel><FloatingLabel caption={<> Категория меню </>}><input name="category" defaultValue={initial.menuCategory??''}/></FloatingLabel><FloatingLabel caption={<> Вариант </>}><input name="variant" defaultValue={initial.variant??''}/></FloatingLabel><FloatingLabel caption={<> Описание </>}><textarea name="description" defaultValue={initial.description??''}/></FloatingLabel>
   <div className={styles.coords}><FloatingLabel caption={<> Выход порции </>}><input name="portion" inputMode="decimal" defaultValue={initial.portion?initial.portion.milli/1000:''}/></FloatingLabel><FloatingLabel caption={<> Единица </>}><select name="portionUnit" defaultValue={initial.portion?.unit??'g'}>{units}</select></FloatingLabel></div>
   <div className={styles.coords}><FloatingLabel caption={<> Цена меню </>}><input name="price" inputMode="decimal" defaultValue={initial.menuPrice?.amount??''}/></FloatingLabel><FloatingLabel caption={<> Валюта </>}><input name="currency" maxLength={3} defaultValue={initial.menuPrice?.currency??''}/></FloatingLabel></div>
   <h3>Состав</h3>{rows.map((r,index)=><Card key={r.id} variant="outlined" className={styles.card}>
    <FloatingLabel caption={<> Ингредиент {index+1}: исходное название </>}><input name={'name-'+r.id} defaultValue={r.ingredientName}/></FloatingLabel>
    <SearchSelect label={'Каталог '+(index+1)} options={options} value={r.ingredientId??''} onChange={id=>setRows(old=>old.map(x=>x.id===r.id?{...x,ingredientId:id||undefined}:x))} onCreate={trigger=>{plus.current=trigger;setCreateFor(r.id)}} createLabel="Добавить ингредиент"/>
    <div className={styles.coords}><FloatingLabel caption={<> Количество </>}><input name={'amount-'+r.id} inputMode="decimal" defaultValue={r.amount?r.amount.milli/1000:''}/></FloatingLabel><FloatingLabel caption={<> Единица </>}><select name={'unit-'+r.id} defaultValue={r.amount?.unit??'g'}>{units}</select></FloatingLabel></div>
    <small>Источник: {r.ingredientSource} · количество: {r.amountSource}. Пустое количество — неизвестно.</small><Button variant="text" disabled={a.busy} onClick={event=>void removeRow(r,event.currentTarget)}>Убрать строку</Button>
   </Card>)}
   <Button variant="tonal" icon="add" onClick={()=>setRows(old=>[...old,{id:crypto.randomUUID(),ingredientName:'',amount:null,ingredientSource:'manual',amountSource:'unknown'}])}>Добавить ингредиент</Button>
   <label><input type="checkbox" name="reviewed" defaultChecked={initial.compositionReviewed}/> Подтверждаю полноту состава</label>
   <ExpansionItem heading={<>КБЖУ из меню</>}><small>Только опубликованные значения с меню; оценки вводите в ручном уточнении или составе.</small><FloatingLabel caption={<> База </>}><select name="basis" defaultValue={initial.menuNutrition?.basis??''}><option value="">Не указана</option><option value="perServing">На порцию</option><option value="per100g">На 100 г</option><option value="per100ml">На 100 мл</option></select></FloatingLabel>
    {NUTRIENT_KEYS.map(k=><FloatingLabel key={k} caption={<> {labels[k]} </>}><input name={'printed-'+k} inputMode="decimal" defaultValue={initial.menuNutrition?.[k]??''}/></FloatingLabel>)}</ExpansionItem>
   <ExpansionItem heading={<>Ручное уточнение КБЖУ на порцию</>}>{NUTRIENT_KEYS.map(k=><div key={k}><FloatingLabel caption={labels[k]}><input name={'manual-'+k} inputMode="decimal" defaultValue={initial.nutritionOverrides?.[k]??''}/></FloatingLabel>{Object.hasOwn(initial.nutritionOverrides??{},k)&&<label><input type="checkbox" name={'reset-'+k}/> Сбросить уточнение</label>}</div>)}</ExpansionItem>
   <Button variant="tonal" onClick={()=>{try{if(formRef.current)check(formRef.current)}catch(e){a.fail(e instanceof Error?e.message:'Проверьте состав.');setPreview('')}}}>Проверить КБЖУ</Button>{preview&&<p role="status">{preview}</p>}
   <div className={styles.actions}><Button type="submit" disabled={a.busy}>{label}</Button><Button variant="text" onClick={close}>Отмена</Button></div>
  </form>{createFor&&<IngredientFormDialog returnFocusRef={plus} cancel={()=>setCreateFor(undefined)} onSaved={ingredient=>{setRows(old=>old.map(x=>x.id===createFor?{...x,ingredientId:ingredient.id}:x));setCreateFor(undefined)}}/>}</>}</EntityDialogShell>
}
type ReviewRow={draft:RestaurantRecipeDraft;action:MenuImportSelection['action'];existing?:StoredRestaurantRecipe;included:boolean;warnings:string[];raw?:string}
export function MenuImportDialog({venue,onCancel,onSaved}:{venue:VenueRecord;onCancel:()=>void;onSaved:()=>void}){
 const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),existing=useLiveQuery(()=>restaurantRecipes.list(venue.id,true),[venue.id],[])
 const [mode,setMode]=useState<'text'|'chatgpt'|'ocr'>('text'),[raw,setRaw]=useState(''),[rows,setRows]=useState<ReviewRow[]>([]),[unparsed,setUnparsed]=useState<string[]>([]),[editing,setEditing]=useState<number>(),[sourceHash,setSourceHash]=useState(''),[files,setFiles]=useState<File[]>([]),[languages,setLanguages]=useState(readOcrLanguagePreference),[progress,setProgress]=useState(''),[working,setWorking]=useState(false),[retainRaw,setRetainRaw]=useState(false),[reviewedRaw,setReviewedRaw]=useState('')
 const ask=useQuestion(),a=useAction(),notify=useNotify(),abort=useRef<AbortController|null>(null),request=useRef(crypto.randomUUID()),reviewLock=useRef(false),reviewGeneration=useRef(0)
 useEffect(()=>()=>{abort.current?.abort();reviewGeneration.current++},[])
 async function review(data:MenuImportV1,source:string){
  const generation=++reviewGeneration.current
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source))
  if(generation!==reviewGeneration.current)return
  request.current=crypto.randomUUID();setReviewedRaw(source);setSourceHash([...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join(''));setUnparsed(data.unparsedLines)
  setRows(data.items.map(item=>{const draft=menuDraft(item,venue.id,data.currency,ingredients),match=existing.find(r=>menuIdentity(r)===menuIdentity(draft));return {draft:match?{...draft,id:match.id}:draft,action:match?'keep':'create',existing:match,included:true,warnings:item.warnings,raw:item.rawText??undefined}}))
 }
 async function parse(){if(reviewLock.current||working)return;if(rows.length){notify('Сначала завершите текущий черновик.','info');return}reviewLock.current=true;setWorking(true);try{await review(mode==='chatgpt'?parseMenuJson(raw):parseMenuPages([raw]),raw)}catch(e){a.fail(e instanceof Error?e.message:'Ошибка импорта.')}finally{reviewLock.current=false;setWorking(false)}}
 async function recognize(){
  if(!files.length||working||rows.length)return
  const c=new AbortController();abort.current=c;setWorking(true)
  try{const texts:string[]=[];const {recognizeLabelImages}=await import('../../infrastructure/ocr/recognition')
   for(const [index,file] of files.entries()){setProgress('Страница '+(index+1)+' из '+files.length);const image=await prepareLabelImage(file,initialTransform());if(c.signal.aborted)return;const result=await recognizeLabelImages([image],()=>{},c.signal,languages);texts.push(result[0]??'')}
   if(!c.signal.aborted){setRaw(texts.join('\n\n'));await review(parseMenuPages(texts),texts.join('\n\n'))}
  }catch(e){if(!c.signal.aborted)a.fail(e instanceof Error?e.message:'Распознавание не удалось.')}finally{if(abort.current===c){abort.current=null;setWorking(false);setProgress('')}}
 }
 function commit(){
  const selections=rows.filter(r=>r.included).map(({draft,action,existing})=>({draft,action,...(action==='create'?{}:{expectedUpdatedAt:existing?.updatedAt})}))
  if(!selections.length){a.fail('Выберите блюда.');return}
  void a.run(async()=>{await restaurantRecipes.commitImport({id:request.current,venueId:venue.id,requestKey:request.current,method:mode,sourceHash,selections,warnings:[...rows.filter(r=>r.included).flatMap(r=>r.warnings),...unparsed.map(line=>'Неразобранная строка: '+line)].slice(0,299).map(w=>w.slice(0,4000)).concat(unparsed.length>0?['Неразобранных строк: '+unparsed.length]:[]),...(retainRaw?{rawText:reviewedRaw}: {})});onSaved()},'Меню сохранено.')
 }
 return <EntityDialogShell title="Импорт меню" onCancel={()=>{abort.current?.abort();reviewGeneration.current++;onCancel()}} dirtyOnClose={rows.length>0||raw.length>0||files.length>0?true:undefined} operation={{status:working||a.busy?'running':'draft',onSuspend:()=>abort.current?.abort()}}>{close=><section className={styles.form}>
  <p>Текст и фото обрабатываются на устройстве. Для варианта ChatGPT вы самостоятельно передаёте фото внешнему сервису.</p>
  {!rows.length&&<><div className={styles.actions}>{(['text','ocr','chatgpt'] as const).map(m=><Button key={m} variant={mode===m?'primary':'tonal'} onClick={()=>setMode(m)} disabled={working}>{m==='text'?'Текст':m==='ocr'?'Фото':'Через ChatGPT'}</Button>)}</div>
  {mode==='chatgpt'&&<Button variant="tonal" onClick={()=>void navigator.clipboard.writeText(MENU_PROMPT).then(()=>notify('Промпт скопирован.')).catch(()=>a.fail('Не удалось скопировать.'))}>Скопировать промпт</Button>}
  {mode==='ocr'?<><OcrLanguagePicker languages={languages} onChange={setLanguages} disabled={working}/><label>Фото меню (до 20 страниц)<input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={working} onChange={e=>{try{const selected=Array.from(e.target.files??[]);if(selected.length>20)throw new Error('Не более 20 страниц.');selected.forEach(validateLabelPhoto);setFiles(selected)}catch(error){a.fail(error instanceof Error?error.message:'Ошибка фото.')}}}/></label><Button disabled={working||!files.length} onClick={()=>void recognize()}>Распознать меню</Button>{working&&<><progress aria-label="Распознавание меню"/><span>{progress}</span><Button variant="text" onClick={()=>abort.current?.abort()}>Отменить распознавание</Button></>}</>:<><FloatingLabel caption={<> {mode==='chatgpt'?'JSON меню':'Текст меню'} </>}><textarea value={raw} disabled={working} onChange={e=>setRaw(e.target.value)} rows={7}/></FloatingLabel><Button disabled={working} onClick={()=>void parse()}>Предпросмотр</Button></>}</>}
  {rows.length>0&&<><p>Проверьте позиции. Совпадения по умолчанию сохраняют существующие исправления.</p><Button variant="text" disabled={a.busy||working} onClick={async()=>{if(await ask({title:'Начать разбор заново?',message:'Исправления текущего черновика будут потеряны. Сохранённые блюда не изменятся.',confirmLabel:'Начать заново',cancelLabel:'Продолжить проверку'})){setRows([]);setUnparsed([]);setSourceHash('');setReviewedRaw('');setRetainRaw(false)}}}>Начать разбор заново</Button>{rows.map((row,index)=><Card key={index} variant="outlined" className={styles.card}><label><input type="checkbox" checked={row.included} onChange={e=>setRows(old=>old.map((r,i)=>i===index?{...r,included:e.target.checked}:r))}/> {row.draft.title}</label>
    {row.existing&&<FloatingLabel caption={<> Совпадение </>}><select value={row.action} onChange={e=>{const action=e.target.value as ReviewRow['action'];setRows(old=>old.map((r,i)=>i===index?{...r,action,draft:action==='create'?{...r.draft,id:crypto.randomUUID(),variant:'Новый вариант'}:{...r.draft,id:r.existing!.id}}:r))}}><option value="keep">Оставить</option><option value="update">Обновить</option><option value="create">Создать вариант</option></select></FloatingLabel>}
    <small>{(()=>{try{const d=row.action==='keep'&&row.existing?editableDish(row.existing):row.draft;return summary(calculateRestaurantNutrition({...d,items:d.items.map(i=>resolveRestaurantItem(i,ingredients.find(x=>x.id===i.ingredientId)))}))}catch{return 'Проверьте состав'}})()}</small><Button variant="tonal" icon="edit" disabled={row.action==='keep'} onClick={()=>setEditing(index)}>Редактировать черновик</Button>{row.action==='keep'&&<small>Для правки явно выберите «Обновить» или «Создать вариант».</small>}{row.warnings.map((w,i)=><small key={i}>{w}</small>)}{row.raw&&<small>{row.raw}</small>}
   </Card>)}<label><input type="checkbox" checked={retainRaw} onChange={e=>setRetainRaw(e.target.checked)}/> Сохранить исходный текст меню вместе с импортом</label><Button variant="tonal" onClick={()=>setRows(old=>[...old,{draft:empty(venue.id),action:'create',included:true,warnings:['Добавлено вручную']}])}>Добавить пропущенное блюдо</Button><Button icon="check" disabled={a.busy} onClick={commit}>Подтвердить выбранные блюда</Button></>}
  {unparsed.length>0&&<ExpansionItem heading={<>Неразобранные строки: {unparsed.length}</>}><ul>{unparsed.map((line,i)=><li key={i}>{line}</li>)}</ul></ExpansionItem>}
  <Button variant="text" onClick={close}>Отмена</Button>
  {editing!==undefined&&rows[editing]&&<DishEditor initial={rows[editing]!.draft} label="Применить к черновику" onCancel={()=>setEditing(undefined)} onApply={draft=>{setRows(old=>old.map((r,i)=>i===editing?{...r,draft}:r));setEditing(undefined)}}/>}
 </section>}</EntityDialogShell>
}
export function RestaurantRecipeDialog({venue,initial,onSaved,onCancel}:{venue:VenueRecord;initial?:StoredRestaurantRecipe;onSaved:()=>void;onCancel:()=>void}){
 const [draft]=useState(()=>initial?editableDish(initial):empty(venue.id))
 return <DishEditor initial={draft} onCancel={onCancel} onSave={async d=>{await restaurantRecipes.save(d,initial?.updatedAt);onSaved()}}/>
}
