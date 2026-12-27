import { RequiredMark } from './RequiredText'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Icon } from '../app/Icon'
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
  options: readonly SearchOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  required?: boolean
  id?: string
  name?: string
  error?: string
}

type Match = { option: SearchOption; index: number }
type Popup = { query: string; active: number }

/** This is a controlled ID selector, not a free-text field. Only an explicit
 * option choice commits. Required fields must be checked by the owning form. */
export function SearchSelect({
  label, options, value, onChange, placeholder = 'Выберите вариант', disabled = false,
  required = false, id, name, error,
}: SearchSelectProps) {
  const generatedId = useId()
  const triggerId = id ?? generatedId
  const labelId = generatedId+'-label'
  const valueId = generatedId+'-value'
  const listId = generatedId+'-options'
  const errorId = generatedId+'-error'
  const countId = generatedId+'-count'
  const requiredId = generatedId+'-required'
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [popup, setPopup] = useState<Popup|null>(null)
  if (disabled && popup) setPopup(null)
  const expanded = Boolean(popup) && !disabled
  const query = popup?.query ?? ''
  const selected = options.find(option=>option.value===value)

  // Keep caller order (including suggested candidates before all other items).
  // Normalize label and aliases just like the local catalogue search.
  const groups = useMemo(()=>{
    const tokens = normalizeSearch(query).split(' ').filter(Boolean)
    const grouped = new Map<string|undefined,Match[]>()
    const seen = new Set<string>()
    options.forEach((option,index)=>{
      if(seen.has(option.value))return
      seen.add(option.value)
      const fields = [option.label,...(option.keywords??[])].map(normalizeSearch)
      if (!tokens.every(token=>fields.some(field=>field.includes(token)))) return
      const group = grouped.get(option.group) ?? []
      group.push({option,index})
      grouped.set(option.group,group)
    })
    return [...grouped.entries()]
  },[options,query])
  const matches = groups.flatMap(([,items])=>items)
  const active = matches.find(item=>item.index===popup?.active) ?? matches[0]
  const activeId = active ? listId+'-'+active.index : undefined

  useEffect(()=>{
    if(!expanded)return
    search.current?.focus()
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node && !root.current?.contains(event.target))setPopup(null)
    }
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[expanded])
  useEffect(()=>{
    if(!expanded||!activeId)return
    const item=document.getElementById(activeId)
    const viewport=list.current
    if(!item||!viewport)return
    const itemBox=item.getBoundingClientRect(), listBox=viewport.getBoundingClientRect()
    // A label can be taller than the viewport at large text sizes. Keep its
    // beginning visible instead of jumping directly to its last lines.
    if(itemBox.top<listBox.top||itemBox.top>=listBox.bottom)viewport.scrollTop+=itemBox.top-listBox.top
    else if(itemBox.height<=listBox.height&&itemBox.bottom>listBox.bottom)viewport.scrollTop+=itemBox.bottom-listBox.bottom
  },[expanded,activeId])

  const open=()=>setPopup({query:'',active:options.findIndex(option=>option.value===value)})
  const close=()=>{setPopup(null);trigger.current?.focus()}
  const choose=(option:SearchOption)=>{close();if(option.value!==value)onChange(option.value)}
  const keyDown=(event:KeyboardEvent<HTMLInputElement>)=>{
    if(event.nativeEvent.isComposing)return
    const current=matches.findIndex(item=>item.index===active?.index)
    let next:number|undefined
    switch(event.key){
      case 'ArrowDown':next=Math.min(matches.length-1,current+1);break
      case 'ArrowUp':next=Math.max(0,current-1);break
      // Preserve ordinary text-editing Home/End when there is a query;
      // Alt+Home/End always navigates to the first/last result.
      case 'Home':if(query&&!event.altKey)return;next=0;break
      case 'End':if(query&&!event.altKey)return;next=matches.length-1;break
      case 'Enter':event.preventDefault();event.stopPropagation();if(active)choose(active.option);return
      case 'Escape':event.preventDefault();event.stopPropagation();close();return
      default:return
    }
    event.preventDefault()
    const item=matches[next]
    if(item)setPopup({query,active:item.index})
  }
  const count=matches.length
  return <div ref={root} className={styles.root} onBlur={event=>{
    if(event.relatedTarget instanceof Node && root.current?.contains(event.relatedTarget))return
    setPopup(null)
  }}>
    <label id={labelId} htmlFor={triggerId} className={styles.label}>{label}{required&&!disabled&&<RequiredMark/>}</label>
    <button ref={trigger} type="button" id={triggerId} className={styles.trigger}
      disabled={disabled} aria-labelledby={labelId+' '+valueId}
      aria-haspopup="listbox" aria-expanded={expanded} aria-controls={expanded?listId:undefined}
      aria-invalid={error?true:undefined} aria-describedby={[required&&!disabled?requiredId:undefined,error?errorId:undefined].filter(Boolean).join(' ')||undefined}
      onClick={()=>expanded?close():open()}
      onKeyDown={event=>{
        if(!expanded&&(event.key==='ArrowDown'||event.key==='ArrowUp')){event.preventDefault();open()}
        else if(expanded&&event.key==='Escape'){event.preventDefault();event.stopPropagation();close()}
      }}>
      <span id={valueId} className={selected&&value?styles.value:styles.placeholder}>{selected?.label??(value?'Выбранный вариант недоступен':placeholder)}</span>
      <span className={styles.chevron} aria-hidden="true"><Icon name="chevron" size={20}/></span>
    </button>
    {required&&!disabled&&<span id={requiredId} className="mf-required-sr">Обязательное поле</span>}
    {name&&<input type="hidden" name={name} value={value} disabled={disabled}/>}
    {error&&<small id={errorId} className={styles.error}>{error}</small>}
    {expanded&&<div className={styles.popup}>
      <input ref={search} type="search" role="combobox" aria-label={'Поиск: '+label}
        aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
        aria-activedescendant={activeId} aria-describedby={error?countId+' '+errorId:countId}
        aria-required={required||undefined} aria-invalid={error?true:undefined}
        autoComplete="off" placeholder="Поиск по вариантам" value={query}
        className={styles.search} onChange={event=>setPopup({query:event.target.value,active:-1})} onKeyDown={keyDown}/>
      <p className={styles.count} id={countId} role="status">{count? 'Вариантов: '+count:'Ничего не найдено'}</p>
      <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} className={styles.list}
        onMouseDown={event=>event.preventDefault()}>
        {groups.map(([group,items],groupIndex)=>{
          const rows=items.map(({option,index})=><div key={option.value} id={listId+'-'+index} role="option"
            aria-selected={option.value===value} data-active={index===active?.index||undefined}
            className={styles.option} onClick={()=>choose(option)}>
            <span>{option.label}</span>{option.value===value&&<Icon name="check" size={20}/>}
          </div>)
          return group===undefined? <div key={groupIndex} role="presentation">{rows}</div> :
            <div key={groupIndex} role="group" aria-label={group}><div className={styles.group} aria-hidden="true">{group}</div>{rows}</div>
        })}
      </div>
    </div>}
  </div>
}
