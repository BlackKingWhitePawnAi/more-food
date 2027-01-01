import {createTranslator} from '../i18n/translate'
import {renderMessage,type MessageInput,type MessageDescriptor} from '../i18n/message'
import type {BuiltInLocale} from '../i18n/locale'
import {journal} from '../infrastructure/diagnostics/journal'
type NativeControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type Mark = { id:string; message:HTMLElement; previousInvalid:string|null;nativeNames?:Record<string,string>;descriptor?:MessageDescriptor }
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
function issue(control:NativeControl,names:Record<string,string>,locale:BuiltInLocale):string|undefined {
  if(!control.willValidate)return
  const emptyText=control.required&&!control.matches('input[type=checkbox],input[type=radio],input[type=file]')&&!control.value.trim()
  if(control.validity.valid&&!emptyText)return
  const t=createTranslator(locale)
  // Legacy explicit names are Russian accusative fragments. In English use
  // the actual accessible label, never a guessed translation of raw names.
  const localNames=locale==='ru'?names:{}
  const label=nameOf(control,localNames)
  const field=localNames[control.name]??(label?t('validation.fieldNamed',{label}):t('validation.field'))
  const v=control.validity
  if(v.badInput||v.typeMismatch)return t('validation.invalidValue',{field})
  if(v.valueMissing||emptyText)return control.matches('input[type=checkbox],input[type=radio]')?t('validation.confirm',{field:localNames[control.name]??t('validation.requiredField')}):t('validation.required',{field})
  if(v.rangeUnderflow||v.rangeOverflow)return t('validation.range',{field})
  if(v.stepMismatch)return t('validation.precision',{field})
  return t('validation.check',{field})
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
export function validateRequiredFields(form:HTMLFormElement,{names={},focus=true}:{names?:Record<string,string>;focus?:boolean}={}):string|undefined {
  clearFieldError(form)
  let first:{control:NativeControl;message:string}|undefined
  const radioNames=new Set<string>()
  for(const control of form.querySelectorAll<NativeControl>('input,select,textarea')){
    const message=issue(control,names,documentLocale())
    if(!message)continue
    if(control.matches('input[type=radio]')&&control.name){
      if(radioNames.has(control.name))continue
      radioNames.add(control.name)
    }
    markFieldError(form,control,message,{focus:false})
    const mark=marks.get(control);if(mark)mark.nativeNames={...names}
    first??={control,message}
  }
  if(first){journal.record('ui','validation','rejected',undefined,'invalid');if(focus)focusField(first.control)}
  return first?.message
}

/** A previously marked native field remains highlighted while still invalid.
 * Do not mark pristine unrelated controls during ordinary typing. */
export function refreshFieldError(scope:HTMLElement,target:HTMLElement,names:Record<string,string>={}):void {
  if(marks.has(target)&&isNative(target)){
    const message=issue(target,names,documentLocale())
    if(message){markFieldError(scope,target,message,{focus:false});const mark=marks.get(target);if(mark)mark.nativeNames={...names};return}
  }
  clearFieldError(scope,target)
}
