import {createTranslator} from '../i18n/translate'
import {localizedValue,messageWith,renderMessage,type MessageInput,type MessageDescriptor} from '../i18n/message'
import type {BuiltInLocale} from '../i18n/locale'
import type {MessageKey,TranslationArgs} from '../i18n/types'
import {journal} from '../infrastructure/diagnostics/journal'
type NativeControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type Mark = { id:string; message:HTMLElement; previousInvalid:string|null;nativeNames?:Record<string,string>;nativeMessageFor?:NativeValidationMessage;descriptor?:MessageDescriptor }
const marks = new WeakMap<HTMLElement,Mark>()
let nextMessage=0

export function focusField(target:HTMLElement):void {
  const focusable=target.matches('input:not([type=hidden]),select,textarea,button,[tabindex]:not([tabindex="-1"])')&&!target.matches(':disabled')
    ?target:target.querySelector<HTMLElement>('input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled),[tabindex]:not([tabindex="-1"])')??target
  focusable.focus({preventScroll:true})
  focusable.scrollIntoView({block:'center'})
}

function removeMark(target:HTMLElement){
  const mark=marks.get(target)
  if(!mark)return
  mark.message.remove()
  const described=(target.getAttribute('aria-describedby')??'').split(/\s+/).filter(id=>id&&id!==mark.id)
  if(described.length)target.setAttribute('aria-describedby',described.join(' '))
  else target.removeAttribute('aria-describedby')
  if(mark.previousInvalid===null)target.removeAttribute('aria-invalid')
  else target.setAttribute('aria-invalid',mark.previousInvalid)
  target.removeAttribute('data-mf-invalid')
  marks.delete(target)
}

/** Only remove errors this helper owns. Existing provenance/help descriptions
 * and declarative React error attributes are not globally erased. */
export function clearFieldError(scope:HTMLElement,target?:HTMLElement):void {
  if(target){
    const marked=target.closest<HTMLElement>('[data-mf-invalid]')
    if(marked&&scope.contains(marked))removeMark(marked)
    return
  }
  if(marks.has(scope))removeMark(scope)
  for(const field of scope.querySelectorAll<HTMLElement>('[data-mf-invalid]'))removeMark(field)
}

/** Mark a particular native control or explicit custom group. Inline text
 * is not a second live alert; the owning submit emits one notify message. */
export function markFieldError(scope:HTMLElement,target:HTMLElement,message:MessageInput,
  {focus=true,container}:{focus?:boolean;container?:HTMLElement}={}):void {
  if(!scope.contains(target))return
  removeMark(target)
  const inline=document.createElement('small')
  const id='mf-field-error-'+(++nextMessage)
  inline.id=id
  inline.className='mf-field-error'
  inline.dataset.mfValidationMessage=''
  inline.textContent=renderMessage(createTranslator(documentLocale()),message)
  const mark:Mark={id,message:inline,previousInvalid:target.getAttribute('aria-invalid'),...(typeof message==='string'?{}:{descriptor:message})}
  marks.set(target,mark)
  const described=new Set((target.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean))
  described.add(id)
  target.setAttribute('aria-describedby',[...described].join(' '))
  target.setAttribute('aria-invalid','true')
  target.dataset.mfInvalid=''
  if(container&&scope.contains(container))container.append(inline)
  else if(target.matches('fieldset,[role=radiogroup],[role=group]'))target.append(inline)
  else {
    const label=target.closest('label')
    if(label&&scope.contains(label)){
      if(target.matches('input[type=checkbox],input[type=radio]'))label.after(inline)
      else {inline.setAttribute('aria-hidden','true');label.append(inline)}
    }else target.after(inline)
  }
  if(focus)focusField(target)
}

function isNative(target:HTMLElement):target is NativeControl {
  return target instanceof HTMLInputElement||target instanceof HTMLSelectElement||target instanceof HTMLTextAreaElement
}
function nameOf(control:NativeControl,names:Record<string,string>):string {
  const named=names[control.name]
  if(named)return named
  // Floating captions explicitly identify the label text. Avoid including
  // nested select options, hint text or inline errors in validation messages.
  const clean=(node:HTMLElement|undefined)=>{
    const copy=node?.cloneNode(true) as HTMLElement|undefined
    copy?.querySelectorAll('[data-mf-validation-message],[aria-hidden=true]').forEach(child=>child.remove())
    return copy?.textContent?.trim()
  }
  const referenced=(control.getAttribute('aria-labelledby')??'').split(/\s+/)
    .map(id=>id?clean(control.ownerDocument.getElementById(id)??undefined):undefined).filter(Boolean).join(' ')
  const label=referenced||control.getAttribute('aria-label')||clean(control.labels?.[0])
  return label?.replace(/\s*\*\s*$/,'').trim()??''
}
function documentLocale():BuiltInLocale{return document.documentElement.lang==='en'?'en':'ru'}
type PlainMessageKey={ [K in MessageKey]:TranslationArgs<K> extends []?K:never }[MessageKey]
type FieldLabelKeys=Readonly<Record<string,PlainMessageKey>>
type NativeValidationOptions={names?:Record<string,string>;focus?:boolean;labelKeys?:FieldLabelKeys;messageFor?:NativeValidationMessage}
type NativeIssueKey='validation.invalidValue'|'validation.confirm'|'validation.required'|'validation.range'|'validation.precision'|'validation.check'
/** Optional presentation override for an already-invalid native control. It
 * cannot turn a valid field into an error or bypass a native constraint. */
export type NativeValidationMessage=(control:NativeControl,issue:NativeIssueKey)=>MessageDescriptor|undefined
function issueKey(control:NativeControl):NativeIssueKey|undefined {
  if(!control.willValidate)return
  const emptyText=control.required&&!control.matches('input[type=checkbox],input[type=radio],input[type=file]')&&!control.value.trim()
  if(control.validity.valid&&!emptyText)return
  const v=control.validity
  if(v.badInput||v.typeMismatch)return 'validation.invalidValue'
  if(v.valueMissing||emptyText)return control.matches('input[type=checkbox],input[type=radio]')?'validation.confirm':'validation.required'
  if(v.rangeUnderflow||v.rangeOverflow)return 'validation.range'
  if(v.stepMismatch)return 'validation.precision'
  return 'validation.check'
}
function issueField(control:NativeControl,names:Record<string,string>,locale:BuiltInLocale,key:NativeIssueKey,sourceLocale:BuiltInLocale,labelKey?:PlainMessageKey):string{
  const t=createTranslator(locale)
  // Russian overrides use grammatical fragments. For an already queued toast,
  // an unknown opposite-language accessible label cannot safely be inferred;
  // use the localized generic field instead. The live inline mark still
  // reads the actual current label after the locale's React commit.
  const localNames=locale==='ru'?names:{}
  const named=localNames[control.name]
  if(key==='validation.confirm')return named??t('validation.requiredField')
  const label=locale===sourceLocale?nameOf(control,localNames):labelKey?t(labelKey):''
  return named??(label?t('validation.fieldNamed',{label}):t('validation.field'))
}
function issue(control:NativeControl,names:Record<string,string>,locale:BuiltInLocale):string|undefined {
  const key=issueKey(control)
  return key?createTranslator(locale)(key,{field:issueField(control,names,locale,key,locale)}):undefined
}
function issueDescription(control:NativeControl,names:Record<string,string>,sourceLocale:BuiltInLocale,labelKeys:FieldLabelKeys):MessageDescriptor|undefined{
  const key=issueKey(control)
  return key?messageWith(key,{field:localizedValue((_t,locale)=>issueField(control,names,locale,key,sourceLocale,labelKeys[control.name]))}):undefined
}

/** A locale switch updates only our previous native field markers after the
 * React commit. Do not revalidate unrelated controls or move focus. */
export function refreshNativeValidationLanguage(locale:BuiltInLocale):void{
  for(const field of document.querySelectorAll<HTMLElement>('[data-mf-invalid]')){
    const mark=marks.get(field)
    if(mark?.descriptor){mark.message.textContent=renderMessage(createTranslator(locale),mark.descriptor);continue}
    if(!mark?.nativeNames||!isNative(field))continue
    const message=issue(field,mark.nativeNames,locale)
    if(message)mark.message.textContent=message
    else removeMark(field)
  }
}
/** Validate all native fields in document order, only on explicit submit.
 * Owning forms still validate domain invariants and custom selectors. */
export function validateRequiredFieldsMessage(form:HTMLFormElement,{names={},focus=true,labelKeys={},messageFor}:NativeValidationOptions={}):MessageDescriptor|undefined {
  clearFieldError(form)
  const locale=documentLocale(),t=createTranslator(locale)
  let first:{control:NativeControl;description:MessageDescriptor}|undefined
  const radioNames=new Set<string>()
  for(const control of form.querySelectorAll<NativeControl>('input,select,textarea')){
    const key=issueKey(control),specific=key?messageFor?.(control,key):undefined
    const description=specific??issueDescription(control,names,locale,labelKeys)
    if(!description)continue
    if(control.matches('input[type=radio]')&&control.name){
      if(radioNames.has(control.name))continue
      radioNames.add(control.name)
    }
    markFieldError(form,control,specific??renderMessage(t,description),{focus:false})
    const mark=marks.get(control);if(mark){mark.nativeNames={...names};mark.nativeMessageFor=messageFor}
    first??={control,description}
  }
  if(first){journal.record('ui','validation','rejected',undefined,'invalid');if(focus)focusField(first.control)}
  return first?.description
}
/** Compatibility helper for code that only needs the current rendered text. */
export function validateRequiredFields(form:HTMLFormElement,options?:NativeValidationOptions):string|undefined{
  const description=validateRequiredFieldsMessage(form,options)
  return description&&renderMessage(createTranslator(documentLocale()),description)
}

/** A previously marked native field remains highlighted while still invalid.
 * Do not mark pristine unrelated controls during ordinary typing. */
export function refreshFieldError(scope:HTMLElement,target:HTMLElement,names:Record<string,string>={},messageFor?:NativeValidationMessage):void {
  if(marks.has(target)&&isNative(target)){
    const contextual=messageFor??marks.get(target)?.nativeMessageFor,key=issueKey(target)
    const message=(key?contextual?.(target,key):undefined)??issue(target,names,documentLocale())
    if(message){markFieldError(scope,target,message,{focus:false});const mark=marks.get(target);if(mark){mark.nativeNames={...names};mark.nativeMessageFor=contextual}return}
  }
  clearFieldError(scope,target)
}
