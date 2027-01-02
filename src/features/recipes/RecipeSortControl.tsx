import {useLocale} from '../../i18n/react'
import type {MessageKey} from '../../i18n/types'
import {Icon} from '../../app/Icon'
import styles from './RecipeSortControl.module.css'
import {FloatingLabel} from '../../ui/FloatingLabel'
import type {RecipeSort} from '../../domain/recipes/sorting'
const options:readonly [RecipeSort,Extract<MessageKey, `sort.${string}`>][]=[['source', 'sort.source'], ['title:asc', 'sort.title.asc'], ['title:desc', 'sort.title.desc'], ['kcal:asc', 'sort.kcal.asc'], ['kcal:desc', 'sort.kcal.desc'], ['proteinG:asc', 'sort.proteinG.asc'], ['proteinG:desc', 'sort.proteinG.desc'], ['fatG:asc', 'sort.fatG.asc'], ['fatG:desc', 'sort.fatG.desc'], ['carbsG:asc', 'sort.carbsG.asc'], ['carbsG:desc', 'sort.carbsG.desc']]
export function RecipeSortControl({value,onChange,label,compact=false}:{value:RecipeSort;label?:string;onChange:(sort:RecipeSort)=>void;compact?:boolean}){
 const {t}=useLocale()
 const select=<select data-testid="recipes.recipeSortControl.recipes" aria-label={label??t('sort.recipes')} value={value} onChange={event=>onChange(event.currentTarget.value as RecipeSort)}>{options.map(([id,label])=><option key={id} value={id}>{t(label)}</option>)}</select>
 return compact?<span className={styles.compact} data-selected={value!=='source'||undefined} title={t(options.find(([id])=>id===value)?.[1]??'sort.source')}><Icon name="filter"/>{select}</span>:<FloatingLabel caption={t('sort.label')}>{select}</FloatingLabel>
}
