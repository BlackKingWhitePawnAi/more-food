import { RequiredText } from './RequiredText'
import { Icon } from '../app/Icon'
import styles from './ChoiceGroup.module.css'

export interface ChoiceOption {
  value: string
  label: string
  disabled?: boolean
}
interface ChoiceGroupProps {
  label: string
  name: string
  options: readonly ChoiceOption[]
  defaultValue?: string
  value?: string
  onChange?: (value: string) => void
  disabled?: boolean
  required?: boolean
  testId?:string
  className?: string
}

/** Native mutually-exclusive radio controls with M3-style visible options.
 * Supports both FormData/defaultValue and controlled values, with native Tab
 * and arrow navigation. Use this for small option sets, not searchable lists. */
export function ChoiceGroup({label,name,options,defaultValue,value,onChange,disabled=false,required=false,className='',testId}:ChoiceGroupProps) {
  const controlled=value!==undefined
  return <fieldset className={`${styles.group} ${className}`} data-choice-name={name} data-testid={testId} data-inspector-scope={testId} disabled={disabled}>
    <legend>{required?<RequiredText>{label}</RequiredText>:label}</legend>
    <div className={styles.choices}>
      {options.map(option=><label key={option.value} className={styles.option}>
        <input data-testid="shared.choice.option" data-inspector-variant={option.value} type="radio" name={name} value={option.value} disabled={option.disabled} required={required}
          {...(controlled?{checked:value===option.value}:{defaultChecked:defaultValue===option.value})}
          onChange={event=>{if(event.currentTarget.checked)onChange?.(option.value)}} />
        <span className={styles.surface}><Icon name="check" size={18}/><span>{option.label}</span></span>
      </label>)}
    </div>
  </fieldset>
}
