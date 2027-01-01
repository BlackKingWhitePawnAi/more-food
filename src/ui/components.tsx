import { FloatingLabel } from './FloatingLabel'
import { RequiredMark } from './RequiredText'
import { cloneElement, useId, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode, type ReactElement } from 'react'
import { Icon, type IconName } from '../app/Icon'
import styles from './components.module.css'

export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'outlined' | 'text' | 'danger'
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; icon?: IconName; trailingIcon?: IconName }
export function Button({ variant='primary', icon, trailingIcon, type='button', children, className='', ...props }: ButtonProps) {
  return <button type={type} className={`${styles.button} ${styles[variant]} ${className}`} {...props}>
    <span className={styles.buttonContents}>{icon && <Icon name={icon} size={20} />}<span className={styles.buttonLabel}>{children}</span>{trailingIcon && <Icon name={trailingIcon} size={20} />}</span>
  </button>
}
type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & {
  icon: IconName; label: string; variant?: ButtonVariant; density?: 'standard' | 'card'
}
export function IconButton({ icon, label, variant='text', density='standard', type='button', className='', ...props }: IconButtonProps) {
  return <button type={type} aria-label={label} title={label} data-card-icon={density==='card'||undefined} className={`${styles.button} ${styles.iconButton} ${density==='card'?styles.cardIconButton:''} ${styles[variant]} ${className}`} {...props}>
    <span className={styles.buttonContents}><Icon name={icon} size={24} /></span>
  </button>
}
export type CardVariant = 'elevated' | 'outlined'
export function Card({ variant='elevated', className='', children, ...props }: HTMLAttributes<HTMLElement> & {variant?:CardVariant}){
  return <section className={`${styles.card} ${variant==='outlined'?styles.outlinedCard:styles.elevatedCard} ${className}`} {...props}>{children}</section>
}
export type BadgeTone = 'neutral' | 'success' | 'info' | 'error'
export function Badge({ tone='neutral', icon, children, className='', ...props }: HTMLAttributes<HTMLSpanElement> & {tone?:BadgeTone;icon?:IconName}) {
  return <span className={`${styles.badge} ${styles[tone]} ${className}`} {...props}>{icon && <Icon name={icon} size={16}/>}<span className={styles.badgeLabel}>{children}</span></span>
}
export function Chip({ children, selected=false, ...props }: ButtonProps & {selected?:boolean}) {
  return <Button variant={selected?'tonal':'text'} aria-pressed={selected} {...props}>{children}</Button>
}
type FieldControlProps = { id?: string; required?:boolean; disabled?:boolean; 'aria-required'?: boolean | 'true' | 'false'; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling' }
export function Field({ label, hint, error, children, className='' }: {label:ReactNode;hint?:ReactNode;error?:ReactNode;children:ReactElement<FieldControlProps>;className?:string}) {
  const fallbackId=useId()
  const id=children.props.id??fallbackId
  const hintId=hint ? id+'-hint' : undefined
  const errorId=error ? id+'-error' : undefined
  const descriptions=[children.props['aria-describedby'],hintId,errorId].filter(Boolean).join(' ')||undefined
  return <div className={`${styles.field} ${className}`}>
    <FloatingLabel htmlFor={id} caption={<>{label}{!children.props.disabled&&(children.props.required||children.props['aria-required']===true||children.props['aria-required']==='true')&&<RequiredMark/>}</>}>
      {cloneElement(children,{id,'aria-describedby':descriptions,'aria-invalid':error ? true : children.props['aria-invalid']})}
    </FloatingLabel>
    {hint&&<small id={hintId}>{hint}</small>}{error&&<small id={errorId} className={styles.fieldError}>{error}</small>}
  </div>
}

export { ExpansionItem } from "./ExpansionItem"
