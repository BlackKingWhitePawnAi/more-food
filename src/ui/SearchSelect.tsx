import {useLocale} from '../i18n/react'
import { RequiredMark } from './RequiredText'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {SearchClearButton} from './SearchField'
import { Icon } from '../app/Icon'
import { IconButton } from './components'
import { normalizeSearch } from '../domain/catalogue/validation'
import styles from './SearchSelect.module.css'
import {keepActiveVisible,useAnchoredListbox} from './useAnchoredListbox'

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
  /** Stable caller-owned test anchor, independent of the accessible name. */
  testId?: string
  name?: string
  error?: string
  /** Entity creation is optional; the caller owns persistence and selection. */
  onCreate?: (trigger:HTMLButtonElement)=>void
  createLabel?: string
  createTestId?: string
  createDisabled?: boolean
}
type Match = { option: SearchOption; index: number }
// null query means show all choices while the selected label is still visible.
type Popup = { query: string|null; active: number }

/** Controlled ID selector with manual list selection. The visible editable
 * field is only a search draft; typing can never write a catalogue ID. */
export function SearchSelect({
  label, visibleLabel, options, value, onChange, placeholder, disabled = false,
  required = false, id, testId, name, error, onCreate, createLabel, createTestId, createDisabled=false,
}: SearchSelectProps) {
  const {t}=useLocale()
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
  const hint=value&&!selected?t('select.unavailable'):selected&&!value?selected.label:placeholder??t('select.choose')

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

  useAnchoredListbox(expanded,input,menu)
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
  return <div ref={root} data-inspector-scope={testId} className={styles.root} data-no-swipe={expanded||undefined} onBlur={event=>{
    if(event.relatedTarget instanceof Node&&root.current?.contains(event.relatedTarget))return
    close()
  }}>
    <div className={styles.field} data-mf-floating="" data-create={Boolean(onCreate)||undefined} data-query-clear={Boolean(expanded&&query)||undefined}>
      <label id={labelId} htmlFor={triggerId} className={styles.label} data-mf-floating-caption="">{visibleLabel?<><span aria-hidden="true">{visibleLabel}</span><span className="mf-required-sr">{label}</span></>:label}{required&&!disabled&&<RequiredMark/>}</label>
      <input ref={input} data-testid={testId} data-draft-value={value} type="text" role="combobox" id={triggerId} className={styles.input} disabled={disabled}
        aria-labelledby={labelId} aria-autocomplete="list" aria-expanded={expanded} aria-controls={expanded?listId:undefined}
        aria-activedescendant={expanded?activeId:undefined} aria-required={required||undefined} aria-invalid={error?true:undefined}
        aria-describedby={[required&&!disabled?requiredId:undefined,error?errorId:undefined].filter(Boolean).join(' ')||undefined}
        autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={hint||' '} title={!expanded?selectedLabel||undefined:undefined}
        value={expanded?(popup?.query??selectedLabel):selectedLabel}
        onFocus={()=>open()} onClick={()=>{if(!expanded)open();else if(popup?.query===null)input.current?.select()}}
        onChange={event=>{event.stopPropagation();setPopup({query:event.target.value,active:-1})}} onKeyDown={keyDown}/>
      {expanded&&query?<SearchClearButton label={t('select.clearSearch',{label})} className={styles.queryClear} onClear={()=>{input.current?.focus({preventScroll:true});setPopup({query:'',active:-1})}}/>:<span className={styles.chevron} aria-hidden="true"><Icon name="chevron" size={20}/></span>}
      {onCreate&&<IconButton className={styles.create} data-testid={createTestId?createTestId:'shared.select.create'} icon="add" variant="tonal" label={createLabel??t('select.create')}
        disabled={disabled||createDisabled} onClick={event=>{
          close()
          input.current?.blur()
          onCreate(event.currentTarget)
        }}/>}
    </div>
    {required&&!disabled&&<span id={requiredId} className="mf-required-sr">{t('select.required')}</span>}
    {name&&<input type="hidden" name={name} value={value} disabled={disabled}/>}
    {error&&<small id={errorId} className={styles.error}>{error}</small>}
    {expanded&&<div ref={menu} popover="manual" className={styles.popup} data-has-options={count>0||undefined}>
      <p className={styles.count} id={countId} role="status">{count?t('select.count',{count}):t('select.empty')}</p>
      <div ref={list} id={listId} role="listbox" aria-labelledby={labelId} className={styles.list} onMouseDown={event=>{if(event.target instanceof Element&&event.target.closest('[role=option]'))event.preventDefault()}}>
        {groups.map(([group,items],groupIndex)=>{
          const rows=items.map(({option,index})=><div key={option.value} id={listId+'-'+index} role="option" data-testid="shared.select.option"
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
