import {journal} from '../infrastructure/diagnostics/journal'
type NativeControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
type Mark = { id:string; message:HTMLElement; previousInvalid:string|null }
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
export function markFieldError(scope:HTMLElement,target:HTMLElement,message:string,
  {focus=true,container}:{focus?:boolean;container?:HTMLElement}={}):void {
  if(!scope.contains(target))return
  removeMark(target)
  const inline=document.createElement('small')
  const id='mf-field-error-'+(++nextMessage)
  inline.id=id
  inline.className='mf-field-error'
  inline.dataset.mfValidationMessage=''
  inline.textContent=message
  const mark={id,message:inline,previousInvalid:target.getAttribute('aria-invalid')}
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
function issue(control:NativeControl,names:Record<string,string>):string|undefined {
  if(!control.willValidate)return
  const emptyText=control.required&&!control.matches('input[type=checkbox],input[type=radio],input[type=file]')&&!control.value.trim()
  if(control.validity.valid&&!emptyText)return
  const label=nameOf(control,names)
  const field=names[control.name]??(label?'поле «'+label+'»':'поле')
  const v=control.validity
  if(v.badInput||v.typeMismatch)return 'Введите корректное значение: '+field+'.'
  if(v.valueMissing||emptyText)return control.matches('input[type=checkbox],input[type=radio]')?'Подтвердите '+(names[control.name]??'обязательное поле')+'.':'Заполните '+field+'.'
  if(v.rangeUnderflow||v.rangeOverflow)return 'Проверьте допустимый диапазон: '+field+'.'
  if(v.stepMismatch)return 'Проверьте точность числа: '+field+'.'
  return 'Проверьте '+field+'.'
}

/** Validate all native fields in document order, only on explicit submit.
 * Owning forms still validate domain invariants and custom selectors. */
export function validateRequiredFields(form:HTMLFormElement,{names={},focus=true}:{names?:Record<string,string>;focus?:boolean}={}):string|undefined {
  clearFieldError(form)
  let first:{control:NativeControl;message:string}|undefined
  const radioNames=new Set<string>()
  for(const control of form.querySelectorAll<NativeControl>('input,select,textarea')){
    const message=issue(control,names)
    if(!message)continue
    if(control.matches('input[type=radio]')&&control.name){
      if(radioNames.has(control.name))continue
      radioNames.add(control.name)
    }
    markFieldError(form,control,message,{focus:false})
    first??={control,message}
  }
  if(first){journal.record('ui','validation','rejected',undefined,'invalid');if(focus)focusField(first.control)}
  return first?.message
}

/** A previously marked native field remains highlighted while still invalid.
 * Do not mark pristine unrelated controls during ordinary typing. */
export function refreshFieldError(scope:HTMLElement,target:HTMLElement,names:Record<string,string>={}):void {
  if(marks.has(target)&&isNative(target)){
    const message=issue(target,names)
    if(message){markFieldError(scope,target,message,{focus:false});return}
  }
  clearFieldError(scope,target)
}
