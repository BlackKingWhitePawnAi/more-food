import { Children, cloneElement, isValidElement, useId, type LabelHTMLAttributes, type ReactElement, type ReactNode } from 'react'

type ControlProps={type?:string;placeholder?:string;'aria-label'?:string;'aria-labelledby'?:string}

/** A real native label, not a placeholder impersonating one. Text fields
 * retain any author-provided placeholder as an example on focus. A single
 * space supplies :placeholder-shown for otherwise unlabelled empty values,
 * including uncontrolled inputs and reset/autofill without a state mirror.
 * An unselected native select uses the idle caption; date/time masks
 * occupy the input so their caption stays notched. Never use this for check/radio/range/file controls. */
export function FloatingLabel({caption,children,...props}:LabelHTMLAttributes<HTMLLabelElement>&{caption:ReactNode}){
  const captionId=useId()
  const items=Children.toArray(children)
  const index=items.findIndex(item=>isValidElement(item)&&typeof item.type==='string'&&['input','textarea','select'].includes(item.type))
  const child=index<0?undefined:items[index] as ReactElement<ControlProps>
  if(child){
    // An explicit caption ID also prevents select option text or following
    // hint/error nodes from accidentally joining the label's accessible name.
    const attributes:ControlProps={}
    if(!child.props['aria-label']&&!child.props['aria-labelledby'])attributes['aria-labelledby']=captionId
    if(child.type==='textarea'||child.type==='input'&&!['date','datetime-local','time','month','week','color'].includes(child.props.type??'text')){
      // Empty placeholder attributes do not reliably activate the selector.
      attributes.placeholder=child.props.placeholder||' '
    }
    items[index]=cloneElement(child,attributes)
  }
  return <label {...props} data-mf-floating=""><span id={captionId} data-mf-floating-caption="">{caption}</span>{items}</label>
}
