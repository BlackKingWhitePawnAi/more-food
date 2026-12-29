import {beginDiagnostic} from '../../infrastructure/diagnostics/journal'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button,Badge, ExpansionItem } from '../../ui/components'
import {useNotify} from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import {useOperationReport} from '../../app/operations'
import {AI_RECIPE_PROMPT,MAX_AI_JSON_BYTES,fetchAiRecipeJson,parseAiRecipeJson,parsePastedAiRecipeJson,type AiRecipe} from '../../infrastructure/import/aiRecipe'
import styles from './Recipes.module.css'

function ImportContent({close,renderReview,onDirtyChange}:{close:()=>void;renderReview:(recipe:AiRecipe,complete:()=>void,cancel:()=>void,trigger:HTMLButtonElement)=>ReactNode;onDirtyChange:(dirty:boolean)=>void}){
  const [text,setText]=useState('')
  const [url,setUrl]=useState('')
  const [parsedText,setParsedText]=useState('')
  const [entries,setEntries]=useState<AiRecipe[]>([])
  const [saved,setSaved]=useState<number[]>([])
  const [selection,setSelection]=useState<{index:number;trigger:HTMLButtonElement}|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const controller=useRef<AbortController|null>(null)
  const fileGeneration=useRef(0)
  const notify=useNotify(),ask=useQuestion()
  const unfinished=entries.length>saved.length
  const stale=entries.length>0&&text!==parsedText
  const hasDraft=Boolean(unfinished||stale||(!entries.length&&(text.trim()||url.trim())))
  useLayoutEffect(()=>{onDirtyChange(hasDraft)},[onDirtyChange,hasDraft])
  useOperationReport({label:'Импорт рецептов с ИИ',dirty:hasDraft,status:busy?'running':error?'error':entries.length?'ready':'draft'})
  useEffect(()=>()=>{controller.current?.abort();fileGeneration.current++},[])
  function install(next:AiRecipe[],sourceText=text){
    setEntries(next);setSaved([]);setError('');setParsedText(sourceText)
  }
  async function replaceAllowed(replacingSource=false){return !(unfinished||replacingSource&&Boolean(text.trim()&&text!==parsedText))||await ask({title:'Заменить черновик рецептов?',message:'Несохранённые рецепты и правки будут потеряны.',confirmLabel:'Заменить черновик',cancelLabel:'Оставить прежний'})}
  async function parse(){if(!await replaceAllowed())return;fileGeneration.current++;const finish=beginDiagnostic('recipes','import');try{install(parsePastedAiRecipeJson(text));finish('success')}catch(error){finish('error','invalid');const message=error instanceof Error?error.message:'Не удалось прочитать JSON.';setError(message);notify(message,'error')}}
  async function getLink(){
    if(!await replaceAllowed(true))return
    fileGeneration.current++
    controller.current?.abort()
    const current=new AbortController();controller.current=current
    setBusy(true);setError('')
    try{const next=await fetchAiRecipeJson(url,current.signal);if(!current.signal.aborted)install(next)}
    catch(error){if(!current.signal.aborted)setError(error instanceof Error?error.message:'Не удалось загрузить JSON. Попробуйте файл или вставку.')}
    finally{if(controller.current===current){controller.current=null;setBusy(false)}}
  }
  async function readFile(file:File|undefined){
    if(!file||!await replaceAllowed(true))return
    const generation=++fileGeneration.current
    const finish=beginDiagnostic('recipes','import')
    if(file.size>MAX_AI_JSON_BYTES){finish('error','invalid');setError('JSON больше 2 МиБ.');return}
    try{const raw=await file.text();if(generation!==fileGeneration.current){finish('cancelled','aborted');return}const next=parseAiRecipeJson(raw);setText(raw);install(next,raw);finish('success')}
    catch(error){if(generation===fileGeneration.current){finish('error','invalid');setError(error instanceof Error?error.message:'Не удалось прочитать файл.')}else finish('cancelled','aborted')}
  }
  return <div className={styles.aiImport}>
    <p>Скопируйте промпт в ChatGPT или другую модель и самостоятельно приложите рецепт. Приложение не передаёт ваши данные модели.</p>
    <ExpansionItem heading={<>Промпт и формат JSON</>}><FloatingLabel caption="Промпт для ИИ"><textarea aria-label="Промпт для ИИ" value={AI_RECIPE_PROMPT} readOnly rows={7}/></FloatingLabel><Button variant="secondary" icon="copy" onClick={async()=>{try{await navigator.clipboard.writeText(AI_RECIPE_PROMPT);notify('Промпт скопирован.')}catch{notify('Выделите и скопируйте промпт вручную.','info')}}}>Скопировать промпт</Button></ExpansionItem>
    <FloatingLabel caption={<>JSON рецептов</>}><textarea rows={6} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={text} disabled={busy} onChange={event=>{fileGeneration.current++;setText(event.target.value)}} placeholder='{"schemaVersion":1,"recipes":[...]}'/></FloatingLabel>
    <div className={styles.actions}><Button disabled={busy||!text.trim()} onClick={parse}>Проверить JSON</Button><label className={styles.aiFile}>Открыть JSON-файл<input type="file" accept=".json,application/json" disabled={busy} onChange={event=>{void readFile(event.target.files?.[0]);event.target.value=''}}/></label></div>
    <ExpansionItem heading={<>Загрузить по публичной HTTPS-ссылке</>}><p className={styles.hint}>Любой обладатель публичной ссылки может прочитать её содержимое. Не публикуйте личные данные. Ссылка должна разрешать CORS и не требовать входа; закрытые ссылки, параметры и редиректы не поддерживаются. При ошибке используйте файл или вставку.</p>
      <FloatingLabel caption={<>Публичная ссылка JSON</>}><input type="url" value={url} disabled={busy} onChange={event=>setUrl(event.target.value)} placeholder="https://…/recipes.json"/></FloatingLabel>
      <Button disabled={busy||!url.trim()} onClick={()=>void getLink()}>Загрузить JSON</Button>
      {busy&&<Button variant="secondary" onClick={()=>{controller.current?.abort();setBusy(false)}}>Отменить загрузку</Button>}
    </ExpansionItem>
    {error&&<p role="alert" className={styles.error}>{error}</p>}
    {stale&&<p className={styles.hint}>JSON изменён; представлен прежний набор. Проверьте новый JSON или <Button variant="text" onClick={()=>setText(parsedText)}>Вернуть прежний JSON</Button>.</p>}
    {entries.length>0&&<section className={styles.aiPreview} aria-label="Предпросмотр рецептов"><h3>Рецепты в JSON: {entries.length}</h3><p className={styles.hint}>Каждый рецепт можно проверить и сохранить отдельно. КБЖУ рассчитывается из ваших ингредиентов; неизвестные количества надо уточнить или оставить в заметках.</p>
      {entries.map((recipe,index)=><article key={index}><strong>{recipe.title??'Рецепт без названия'}</strong><span>{recipe.servings===null?'Порции неизвестны':recipe.servings+' порц.'} · {recipe.items.length} ингредиентов</span>
        {saved.includes(index)?<Badge tone="success">Сохранён</Badge>:<Button variant="secondary" disabled={Boolean(selection)||busy||stale} onClick={event=>setSelection({index,trigger:event.currentTarget})}>Проверить рецепт «{recipe.title??'Без названия'}»</Button>}</article>)}
    </section>}
    <Button variant="secondary" disabled={busy} onClick={close}>{entries.length&&saved.length===entries.length&&!stale?'Готово':'Закрыть импорт'}</Button>
    {selection&&renderReview(entries[selection.index]!,()=>{setSaved(previous=>[...previous,selection.index]);setSelection(null)},()=>setSelection(null),selection.trigger)}
  </div>
}
export function AiRecipeImport({onCancel,returnFocusRef,renderReview}:{onCancel:()=>void;returnFocusRef:{readonly current:HTMLElement|null};renderReview:Parameters<typeof ImportContent>[0]['renderReview']}){
  const dirty=useRef(false)
  return <EntityDialogShell title="Импорт рецептов с ИИ" returnFocusRef={returnFocusRef} onCancel={onCancel}
    dirtyOnClose={()=>dirty.current}>
    {close=><ImportContent close={close} renderReview={renderReview} onDirtyChange={value=>{dirty.current=value}}/>}
  </EntityDialogShell>
}
