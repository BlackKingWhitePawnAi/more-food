import { RequiredMark } from './RequiredText'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../app/Icon'
import { IconButton } from './components'
import { normalizeSearch } from '../domain/catalogue/validation'
import styles from './SearchSelect.module.css'

export type SearchOption = {
  value: string
  label: string
  keywords?: readonly string[]
  group?: string
}
type SearchSelectProps = {
  label: string
  /** A shorter visible caption retains the full accessible label. */
  visibleLabel?:string
  options: readonly SearchOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  required?: boolean
  id?: string
  name?: string
  error?: string
  /** Entity creation is optional; the caller owns persistence and selection. */
  onCreate?: (trigger:HTMLButtonElement)=>void
  createLabel?: string
  createDisabled?: boolean
}
type Match = { option: SearchOption; index: number }
// null query means show all choices while the selected label is still visible.
type Popup = { query: string|null; active: number }

/** Anchor a top-layer menu in the *visual* viewport. On mobile the layout
 * viewport often does not shrink when the keyboard appears. */
function positionMenu(field: HTMLInputElement, panel: HTMLElement, reveal: boolean) {
  const vv=window.visualViewport
  const viewport={left:vv?.offsetLeft??0,top:vv?.offsetTop??0,width:vv?.width??window.innerWidth,height:vv?.height??window.innerHeight}
  const inset=8,gap=4
  const left=viewport.left+inset,right=viewport.left+viewport.width-inset
  const top=viewport.top+inset,bottom=viewport.top+viewport.height-inset
  let rect=field.getBoundingClientRect()
  if(reveal&&(rect.top<top||rect.bottom>bottom)){
    field.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'})
    rect=field.getBoundingClientRect()
    // Some browsers scroll against the layout viewport rather than the
    // shorter visual viewport. Correct any remaining vertical discrepancy
    // in the nearest scrollable ancestor (including a modal), then the page.
    let delta=rect.bottom>bottom?rect.bottom-bottom:rect.top<top?rect.top-top:0
    for(let ancestor=field.parentElement;delta&&ancestor&&ancestor!==document.body;ancestor=ancestor.parentElement){
      if(ancestor.scrollHeight>ancestor.clientHeight&&/auto|scroll/.test(getComputedStyle(ancestor).overflowY)){
        const previous=ancestor.scrollTop
        ancestor.scrollTop+=delta
        delta-=ancestor.scrollTop-previous
      }
      if(ancestor.matches('dialog[open]'))break
    }
    if(delta&&!field.closest('dialog[open]'))window.scrollBy({top:delta,behavior:'instant'})
    rect=field.getBoundingClientRect()
  }
  const below=Math.max(0,bottom-Math.max(top,rect.bottom+gap))
  const above=Math.max(0,Math.min(bottom,rect.top-gap)-top)
  const flip=below<Math.min(192,viewport.height*.42)&&above>below
  const available=flip?above:below
  // If browser has not yet scrolled a focused control into view, reserve
  // the visible region; the next viewport/scroll event reanchors it.
  const width=Math.min(rect.width,Math.max(0,right-left))
  const x=Math.max(left,Math.min(rect.left,right-width))
  panel.style.left=x+'px'
  panel.style.width=width+'px'
  panel.style.top=(flip?Math.min(bottom,rect.top-gap):Math.max(top,Math.min(bottom,rect.bottom+gap)))+'px'
  panel.style.maxHeight=Math.max(0,Math.min(available,288))+'px'
  panel.dataset.side=flip?'above':'below'
  panel.toggleAttribute('data-compact',available<100)
  if(reveal){
    const list=panel.querySelector<HTMLElement>('[role=listbox]')
    const item=panel.querySelector<HTMLElement>('[role=option][data-active]')
    if(list&&item)keepActiveVisible(list,item)
  }
}

function keepActiveVisible(viewport:HTMLElement,item:HTMLElement){
  const itemBox=item.getBoundingClientRect(),listBox=viewport.getBoundingClientRect()
  if(itemBox.top<listBox.top||itemBox.top>=listBox.bottom)viewport.scrollTop+=itemBox.top-listBox.top
  else if(itemBox.height<=listBox.height&&itemBox.bottom>listBox.bottom)viewport.scrollTop+=itemBox.bottom-listBox.bottom
}

/** Controlled ID selector with manual list selection. The visible editable
 * field is only a search draft; typing can never write a catalogue ID. */
export function SearchSelect({
  label, visibleLabel, options, value, onChange, placeholder = 'Выберите вариант', disabled = false,
  required = false, id, name, error, onCreate, createLabel='Создать вариант', createDisabled=false,
}: SearchSelectProps) {
  const generatedId=useId()
  const triggerId=id??generatedId,labelId=generatedId+'-label',listId=generatedId+'-options'
  const errorId=generatedId+'-error',countId=generatedId+'-count',requiredId=generatedId+'-required'
  const root=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const menu=useRef<HTMLDivElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const [popup,setPopup]=useState<Popup|null>(null)
  if(disabled&&popup)setPopup(null)
  const expanded=Boolean(popup)&&!disabled
  const query=popup?.query??''
  const selected=options.find(option=>option.value===value)
  const selectedLabel=value?selected?.label??'': ''
  const hint=value&&!selected?'Выбранный вариант недоступен':selected&&!value?selected.label:placeholder

  const groups=useMemo(()=>{
    const tokens=normalizeSearch(query).split(' ').filter(Boolean)
    const grouped=new Map<string|undefined,Match[]>(),seen=new Set<string>()
    options.forEach((option,index)=>{
      if(seen.has(option.value))return
      seen.add(option.value)
      const fields=[option.label,...(option.keywords??[])].map(normalizeSearch)
      if(!tokens.every(token=>fields.some(field=>field.includes(token))))return
      const group=grouped.get(option.group)??[]
      group.push({option,index});grouped.set(option.group,group)
    })
    return [...grouped.entries()]
  },[options,query])
  const matches=groups.flatMap(([,items])=>items)
  const active=matches.find(item=>item.index===popup?.active)??matches[0]
  const activeId=active?listId+'-'+active.index:undefined

  useLayoutEffect(()=>{
    if(!expanded||!input.current||!menu.current)return
    const field=input.current,panel=menu.current
    // Manual popover is a native top layer, including inside a modal dialog.
    // A fixed-position fallback works on older browsers with no Popover API.
    if(typeof panel.showPopover==='function')panel.showPopover()
    let frame=0,needsReveal=false
    const schedule=(reveal=false)=>{
      needsReveal||=reveal
      if(frame)return
      frame=requestAnimationFrame(()=>{frame=0;positionMenu(field,panel,needsReveal);needsReveal=false})
    }
    const resize=()=>schedule(true),scroll=()=>schedule()
    positionMenu(field,panel,true)
    const observer=new ResizeObserver(scroll)
    observer.observe(field)
    window.addEventListener('resize',resize)
    document.addEventListener('scroll',scroll,true)
    window.visualViewport?.addEventListener('resize',resize)
    window.visualViewport?.addEventListener('scroll',scroll)
    return ()=>{
      cancelAnimationFrame(frame);observer.disconnect()
      window.removeEventListener('resize',resize)
      document.removeEventListener('scroll',scroll,true)
      window.visualViewport?.removeEventListener('resize',resize)
      window.visualViewport?.removeEventListener('scroll',scroll)
      if(typeof panel.hidePopover==='function'&&panel.matches(':popover-open'))panel.hidePopover()
    }
  },[expanded])
  useEffect(()=>{
    if(!expanded)return
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!root.current?.contains(event.target))setPopup(null)
    }
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[expanded])
  useLayoutEffect(()=>{
    if(!expanded||!activeId)return
    const item=document.getElementById(activeId),viewport=list.current
    if(!item||!viewport)return
    keepActiveVisible(viewport,item)
  },[expanded,activeId])

  const open=()=>{
    if(disabled)return
    setPopup({query:null,active:options.findIndex(option=>option.value===value)})
    input.current?.select()
  }
  const close=()=>setPopup(null)
  const choose=(option:SearchOption)=>{input.current?.focus({preventScroll:true});close();if(option.value!==value)onChange(option.value)}
  const keyDown=(event:KeyboardEvent<HTMLInputElement>)=>{
    if(event.nativeEvent.isComposing)return
    if(!expanded){
      if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Enter'){event.preventDefault();event.stopPropagation();open()}
      return
    }
    const current=matches.findIndex(item=>item.index===active?.index)
    let next:number|undefined
    switch(event.key){
      case 'ArrowDown':next=Math.min(matches.length-1,current+1);break
      case 'ArrowUp':next=Math.max(0,current-1);break
      case 'Home':if(popup?.query!==null&&!event.altKey)return;next=0;break
      case 'End':if(popup?.query!==null&&!event.altKey)return;next=matches.length-1;break
      case 'Enter':event.preventDefault();event.stopPropagation();if(active)choose(active.option);return
      case 'Escape':event.preventDefault();event.stopPropagation();close();return
      default:return
    }
    event.preventDefault()
    const item=matches[next]
    if(item)setPopup({query:popup?.query??null,active:item.index})
  }
  const count=matches.length
  return <div ref={root} className={styles.root} data-no-swipe={expanded||undefined} onBlur={event=>{
    if(event.relatedTarget instanceof Node&&root.current?.contains(event.relatedTarget))return
    close()
  }}>
    <div className={styles.field} data-mf-floating="" data-create={Boolean(onCreate)||undefined}>
      <label id={labelId} htmlFor={triggerId} className={styles.label} data-mf-floating-caption="">{visibleLabel?<><span aria-hidden="true">{visibleLabel}</span><span className="mf-required-sr">{label}</span></>:label}{required&&!disabled&&<RequiredMark/>}</label>
      <input ref={input} data-draft-value={value} type="text" role="combobox" id={triggerId} className={styles.input} disabled={disabled}
        aria-labelledby={labelId} aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded?listId:undefined}
        aria-activedescendant={expanded?activeId:undefined} aria-required={required||undefined} aria-invalid={error?true:undefined}
        aria-describedby={[required&&!disabled?requiredId:undefined,error?errorId:undefined].filter(Boolean).join(' ')||undefined}
        autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={hint||' '} title={!expanded?selectedLabel||undefined:undefined}
        value={expanded?(popup?.query??selectedLabel):selectedLabel}
        onFocus={()=>open()} onClick={()=>{if(!expanded)open();else if(popup?.query===null)input.current?.select()}}
        onChange={event=>{event.stopPropagation();setPopup({query:event.target.value,active:-1})}} onKeyDown={keyDown}/>
      <span className={styles.chevron} aria-hidden="true"><Icon name="chevron" size={20}/></span>
      {onCreate&&<IconButton className={styles.create} icon="add" variant="tonal" label={createLabel}
        disabled={disabled||createDisabled} onClick={event=>{
          close()
          input.current?.blur()
          onCreate(event.currentTarget)
        }}/>}
    </div>
    {required&&!disabled&&<span id={requiredId} className="mf-required-sr">Обязательное поле</span>}
    {name&&<input type="hidden" name={name} value={value} disabled={disabled}/>}
    {error&&<small id={errorId} className={styles.error}>{error}</small>}
    {expanded&&<div ref={menu} popover="manual" className={styles.popup} data-has-options={count>0||undefined}>
      <p className={styles.count} id={countId} role="status">{count?'Вариантов: '+count:'Ничего не найдено'}</p>
      <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} className={styles.list} onMouseDown={event=>{if(event.target instanceof Element&&event.target.closest('[role=option]'))event.preventDefault()}}>
        {groups.map(([group,items],groupIndex)=>{
          const rows=items.map(({option,index})=><div key={option.value} id={listId+'-'+index} role="option"
            aria-selected={option.value===value} data-active={index===active?.index||undefined}
            className={styles.option} onClick={()=>choose(option)}>
            <span>{option.label}</span>{option.value===value&&<Icon name="check" size={20}/>}
          </div>)
          return group===undefined?<div key={groupIndex} role="presentation">{rows}</div>:
            <div key={groupIndex} role="group" aria-label={group}><div className={styles.group} aria-hidden="true">{group}</div>{rows}</div>
        })}
      </div>
    </div>}
  </div>
}
