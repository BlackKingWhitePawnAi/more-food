/** Read current control semantics, not HTML/defaultValue. Transient autocomplete
 * search text, focus, menu state, error messages and progress are not values. */
export function draftSnapshot(dialog:HTMLDialogElement):string {
  const values:unknown[]=[]
  const controls=dialog.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement|HTMLElement>('input, textarea, select, [data-draft-value], button[aria-pressed]')
  for(const element of controls){
    if(element.closest('dialog')!==dialog||element.closest('[data-draft-ignore]'))continue
    const name=element.getAttribute('name')??element.getAttribute('aria-label')??''
    if(element.hasAttribute('data-draft-value')){values.push(['value',name,element.getAttribute('data-draft-value')]);continue}
    if(element instanceof HTMLInputElement){
      if(['button','reset','submit','image'].includes(element.type))continue
      if(element.type==='file')values.push(['file',name,Array.from(element.files??[],file=>[file.name,file.size,file.lastModified,file.type])])
      else if(element.type==='checkbox'||element.type==='radio')values.push([element.type,name,element.value,element.checked])
      else values.push([element.type,name,element.value])
    }else if(element instanceof HTMLSelectElement)values.push(['select',name,Array.from(element.selectedOptions,option=>option.value)])
    else if(element instanceof HTMLTextAreaElement)values.push(['textarea',name,element.value])
    else if(element.hasAttribute('aria-pressed'))values.push(['pressed',name||element.textContent?.trim(),element.getAttribute('aria-pressed')])
  }
  return JSON.stringify(values)
}
export function hasDraftMarker(dialog:HTMLDialogElement):boolean {
  return Array.from(dialog.querySelectorAll('[data-draft-dirty="true"],[data-draft-dirty=""],[aria-busy="true"]')).some(element=>element.closest('dialog')===dialog)
}
