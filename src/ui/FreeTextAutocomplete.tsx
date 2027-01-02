import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from 'react'
import {useLocale} from '../i18n/react'
import {SearchClearButton} from './SearchField'
import {FloatingLabel} from './FloatingLabel'
import {keepActiveVisible,useAnchoredListbox} from './useAnchoredListbox'
import styles from './SearchSelect.module.css'

/** Editable text (not an ID selector). Only explicit list selection replaces
 * the draft; typing remains valid even when there are no matching options. */
export function FreeTextAutocomplete({label,name,value,onChange,options,describedBy,hint,disabled=false,testId}:{
  testId?:string;label:string;name:string;value:string;onChange:(value:string)=>void;options:readonly string[]
  describedBy?:string;hint?:ReactNode;disabled?:boolean
}){
  const {t}=useLocale()
  const id=useId(),listId=id+'-options'
  const root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null)
  const menu=useRef<HTMLDivElement>(null),list=useRef<HTMLDivElement>(null)
  const composing=useRef(false)
  const [open,setOpen]=useState(false),[activeValue,setActiveValue]=useState<string>()
  const expanded=open&&!disabled&&options.length>0
  const activeIndex=activeValue===undefined?-1:options.indexOf(activeValue)
  const activeId=expanded&&activeIndex>=0?listId+'-'+activeIndex:undefined
  useAnchoredListbox(expanded,input,menu,true)
  useEffect(()=>{
    if(!expanded)return
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Node&&!root.current?.contains(event.target))setOpen(false)
    }
    document.addEventListener('pointerdown',outside,true)
    return ()=>document.removeEventListener('pointerdown',outside,true)
  },[expanded])
  useLayoutEffect(()=>{
    if(activeId&&list.current){
      const item=document.getElementById(activeId)
      if(item)keepActiveVisible(list.current,item)
    }
  },[activeId])
  function close(){setOpen(false);setActiveValue(undefined)}
  function show(){if(!disabled&&!composing.current){setOpen(true);setActiveValue(undefined)}}
  function choose(brand:string){
    input.current?.focus({preventScroll:true})
    close()
    onChange(brand)
  }
  function keyDown(event:KeyboardEvent<HTMLInputElement>){
    if(event.nativeEvent.isComposing||composing.current)return
    if(event.key==='Escape'&&expanded){
      event.preventDefault();event.stopPropagation();close();return
    }
    if((event.key==='ArrowDown'||event.key==='ArrowUp')&&options.length){
      event.preventDefault();event.stopPropagation();setOpen(true)
      const next=event.key==='ArrowDown'?Math.min(activeIndex+1,options.length-1):activeIndex<0?options.length-1:Math.max(activeIndex-1,0)
      setActiveValue(options[next]);return
    }
    if(event.key==='Enter'&&expanded){
      event.preventDefault();event.stopPropagation()
      const selected=options[activeIndex]
      if(selected!==undefined)choose(selected)
      else close()
    }
  }
  return <div ref={root} data-inspector-scope={testId} className={styles.root} data-no-swipe={expanded||undefined} onBlur={event=>{
    if(!(event.relatedTarget instanceof Node&&root.current?.contains(event.relatedTarget)))close()
  }}>
    <div className={styles.freeTextRow}><FloatingLabel caption={label}>
      <input ref={input} data-testid={testId} name={name} aria-label={label} role="combobox" aria-autocomplete="list"
        aria-expanded={expanded} aria-controls={expanded?listId:undefined} aria-activedescendant={activeId}
        aria-describedby={describedBy} autoComplete="off" value={value} disabled={disabled}
        onFocus={show} onClick={()=>{if(!open)show()}}
        onCompositionStart={()=>{composing.current=true;close()}} onCompositionEnd={()=>{composing.current=false;show()}}
        onChange={event=>{onChange(event.target.value);show()}} onKeyDown={keyDown}/>
      {hint}
    </FloatingLabel>
    {value&&!disabled&&<SearchClearButton label={t('common.clearField',{label})} className={styles.freeTextClear} onClear={()=>{input.current?.focus({preventScroll:true});onChange('');show()}}/>}</div>
    {expanded&&<div ref={menu} popover="manual" className={styles.popup} data-has-options>
      <div ref={list} id={listId} role="listbox" aria-label={label} className={styles.list}
        onMouseDown={event=>{if(event.target instanceof Element&&event.target.closest('[role=option]'))event.preventDefault()}}>
        {options.map((brand,index)=><div key={brand} id={listId+'-'+index} role="option" data-testid="shared.autocomplete.option" aria-selected={activeIndex===index}
          data-active={activeIndex===index||undefined} className={styles.option} onClick={()=>choose(brand)}><span>{brand}</span></div>)}
      </div>
    </div>}
  </div>
}
