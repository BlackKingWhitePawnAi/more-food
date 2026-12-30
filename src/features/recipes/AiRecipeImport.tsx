import {useLocale} from '../../i18n/react'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import {aiImportError} from './importMessages'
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
  const {t,locale}=useLocale()
  const prompt=t("importAi.prompt",{example:locale==='ru'?AI_RECIPE_PROMPT.slice(AI_RECIPE_PROMPT.indexOf('\n')+1):JSON.stringify({schemaVersion:1,recipes:[{title:'Buckwheat',servings:null,category:null,instructions:null,items:[{name:'Buckwheat',amount:100,unit:'g',rawText:'Buckwheat 100 g'},{name:'Salt',amount:null,unit:null,rawText:'Salt to taste'}]}]})})
  const [text,setText]=useState('')
  const [url,setUrl]=useState('')
  const [parsedText,setParsedText]=useState('')
  const [entries,setEntries]=useState<AiRecipe[]>([])
  const [saved,setSaved]=useState<number[]>([])
  const [selection,setSelection]=useState<{index:number;trigger:HTMLButtonElement}|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState<MessageInput>('')
  const controller=useRef<AbortController|null>(null)
  const fileGeneration=useRef(0)
  const notify=useNotify(),ask=useQuestion()
  const unfinished=entries.length>saved.length
  const stale=entries.length>0&&text!==parsedText
  const hasDraft=Boolean(unfinished||stale||(!entries.length&&(text.trim()||url.trim())))
  useLayoutEffect(()=>{onDirtyChange(hasDraft)},[onDirtyChange,hasDraft])
  useOperationReport({label:t("importAi.title"),dirty:hasDraft,status:busy?'running':error?'error':entries.length?'ready':'draft'})
  useEffect(()=>()=>{controller.current?.abort();fileGeneration.current++},[])
  function install(next:AiRecipe[],sourceText=text){
    setEntries(next);setSaved([]);setError('');setParsedText(sourceText)
  }
  async function replaceAllowed(replacingSource=false){return !(unfinished||replacingSource&&Boolean(text.trim()&&text!==parsedText))||await ask({title:message("importAi.replaceTitle"),message:message("importAi.replaceText"),confirmLabel:message("importAi.replace"),cancelLabel:message("importAi.keep")})}
  async function parse(){if(!await replaceAllowed())return;fileGeneration.current++;const finish=beginDiagnostic('recipes','import');try{install(parsePastedAiRecipeJson(text));finish('success')}catch(error){finish('error','invalid');const detail=aiImportError(error,message("importAi.parseFailed"));setError(detail);notify(detail,'error')}}
  async function getLink(){
    if(!await replaceAllowed(true))return
    fileGeneration.current++
    controller.current?.abort()
    const current=new AbortController();controller.current=current
    setBusy(true);setError('')
    try{const next=await fetchAiRecipeJson(url,current.signal);if(!current.signal.aborted)install(next)}
    catch(error){if(!current.signal.aborted)setError(aiImportError(error,message("importAi.loadFailed")))}
    finally{if(controller.current===current){controller.current=null;setBusy(false)}}
  }
  async function readFile(file:File|undefined){
    if(!file||!await replaceAllowed(true))return
    const generation=++fileGeneration.current
    const finish=beginDiagnostic('recipes','import')
    if(file.size>MAX_AI_JSON_BYTES){finish('error','invalid');setError(message("importAi.tooLarge"));return}
    try{const raw=await file.text();if(generation!==fileGeneration.current){finish('cancelled','aborted');return}const next=parseAiRecipeJson(raw);setText(raw);install(next,raw);finish('success')}
    catch(error){if(generation===fileGeneration.current){finish('error','invalid');setError(aiImportError(error,message("importAi.fileFailed")))}else finish('cancelled','aborted')}
  }
  return <div className={styles.aiImport}>
    <p>{t("importAi.instructions")}</p>
    <ExpansionItem heading={<>{t("importAi.promptFormat")}</>}><FloatingLabel caption={t("importAi.promptLabel")}><textarea aria-label={t("importAi.promptLabel")} value={prompt} readOnly rows={7}/></FloatingLabel><Button variant="secondary" icon="copy" onClick={async()=>{try{await navigator.clipboard.writeText(prompt);notify(message("importAi.copied"))}catch{notify(message("importAi.copyManually"),'info')}}}>{t("importAi.copy")}</Button></ExpansionItem>
    <FloatingLabel caption={<>{t("importAi.json")}</>}><textarea rows={6} spellCheck={false} autoCapitalize="off" autoCorrect="off" value={text} disabled={busy} onChange={event=>{fileGeneration.current++;setText(event.target.value)}} placeholder='{"schemaVersion":1,"recipes":[...]}'/></FloatingLabel>
    <div className={styles.actions}><Button disabled={busy||!text.trim()} onClick={parse}>{t("importAi.check")}</Button><label className={styles.aiFile}>{t("importAi.openFile")}<input type="file" accept=".json,application/json" disabled={busy} onChange={event=>{void readFile(event.target.files?.[0]);event.target.value=''}}/></label></div>
    <ExpansionItem heading={<>{t("importAi.linkHeading")}</>}><p className={styles.hint}>{t("importAi.linkHint")}</p>
      <FloatingLabel caption={<>{t("importAi.link")}</>}><input type="url" value={url} disabled={busy} onChange={event=>setUrl(event.target.value)} placeholder="https://…/recipes.json"/></FloatingLabel>
      <Button disabled={busy||!url.trim()} onClick={()=>void getLink()}>{t("importAi.load")}</Button>
      {busy&&<Button variant="secondary" onClick={()=>{controller.current?.abort();setBusy(false)}}>{t("importAi.cancelLoad")}</Button>}
    </ExpansionItem>
    {error&&<p role="alert" className={styles.error}>{renderMessage(t,error)}</p>}
    {stale&&<p className={styles.hint}>{t("importAi.stale")}{' '}<Button variant="text" onClick={()=>setText(parsedText)}>{t("importAi.restore")}</Button>.</p>}
    {entries.length>0&&<section className={styles.aiPreview} aria-label={t("importAi.preview")}><h3>{t("importAi.count",{count:entries.length})}</h3><p className={styles.hint}>{t("importAi.reviewHint")}</p>
      {entries.map((recipe,index)=><article key={index}><strong>{recipe.title??t("importAi.untitled")}</strong><span>{recipe.servings===null?t("importAi.unknownServings"):t("importAi.servings",{count:recipe.servings})} · {t("importAi.ingredientCount",{count:recipe.items.length})}</span>
        {saved.includes(index)?<Badge tone="success">{t("importAi.saved")}</Badge>:<Button variant="secondary" disabled={Boolean(selection)||busy||stale} onClick={event=>setSelection({index,trigger:event.currentTarget})}>{t("importAi.review",{name:recipe.title??t("importAi.noTitle")})}</Button>}</article>)}
    </section>}
    <Button variant="secondary" disabled={busy} onClick={close}>{entries.length&&saved.length===entries.length&&!stale?t("importAi.done"):t("importAi.close")}</Button>
    {selection&&renderReview(entries[selection.index]!,()=>{setSaved(previous=>[...previous,selection.index]);setSelection(null)},()=>setSelection(null),selection.trigger)}
  </div>
}
export function AiRecipeImport({onCancel,returnFocusRef,renderReview}:{onCancel:()=>void;returnFocusRef:{readonly current:HTMLElement|null};renderReview:Parameters<typeof ImportContent>[0]['renderReview']}){
  const {t}=useLocale()
  const dirty=useRef(false)
  return <EntityDialogShell title={t("importAi.title")} returnFocusRef={returnFocusRef} onCancel={onCancel}
    dirtyOnClose={()=>dirty.current}>
    {close=><ImportContent close={close} renderReview={renderReview} onDirtyChange={value=>{dirty.current=value}}/>}
  </EntityDialogShell>
}
