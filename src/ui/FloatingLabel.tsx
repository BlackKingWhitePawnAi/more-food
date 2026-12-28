import { Children, cloneElement, isValidElement, type LabelHTMLAttributes, type ReactElement, type ReactNode } from 'react'

type ControlProps={type?:string;placeholder?:string}

/** A real native label, not a placeholder impersonating one. Text fields
 * retain any author-provided placeholder as an example on focus. A single
 * space supplies :placeholder-shown for otherwise unlabelled empty values,
 * including uncontrolled inputs and reset/autofill without a state mirror.
 * An unselected native select uses the idle caption; date/time masks
 * occupy the input so their caption stays notched. Never use this for check/radio/range/file controls. */
export function FloatingLabel({caption,children,...props}:LabelHTMLAttributes<HTMLLabelElement>&{caption:ReactNode}){
  const items=Children.toArray(children)
  const index=items.findIndex(item=>isValidElement(item)&&typeof item.type==='string'&&['input','textarea','select'].includes(item.type))
  const child=index<0?undefined:items[index] as ReactElement<ControlProps>
  if(child&&(child.type==='textarea'||child.type==='input'&&!['date','datetime-local','time','month','week','color'].includes(child.props.type??'text'))){
    // Empty placeholder attributes do not reliably activate the selector.
    items[index]=cloneElement(child,{placeholder:child.props.placeholder||' '})
  }
  return <label {...props} data-mf-floating=""><span data-mf-floating-caption="">{caption}</span>{items}</label>
}
