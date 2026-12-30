import {Icon} from '../../app/Icon'
import styles from './RecipeSortControl.module.css'
import {FloatingLabel} from '../../ui/FloatingLabel'
import type {RecipeSort} from '../../domain/recipes/sorting'
const options:readonly [RecipeSort,string][]=[
 ['source','По умолчанию'],['title:asc','Название: А–Я'],['title:desc','Название: Я–А'],
 ['kcal:asc','Калории: меньше → больше'],['kcal:desc','Калории: больше → меньше'],
 ['proteinG:asc','Белки: меньше → больше'],['proteinG:desc','Белки: больше → меньше'],
 ['fatG:asc','Жиры: меньше → больше'],['fatG:desc','Жиры: больше → меньше'],
 ['carbsG:asc','Углеводы: меньше → больше'],['carbsG:desc','Углеводы: больше → меньше'],
]
export function RecipeSortControl({value,onChange,label='Сортировка рецептов',compact=false}:{value:RecipeSort;label?:string;onChange:(sort:RecipeSort)=>void;compact?:boolean}){
 const select=<select aria-label={label} value={value} onChange={event=>onChange(event.currentTarget.value as RecipeSort)}>{options.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
 return compact?<span className={styles.compact} data-selected={value!=='source'||undefined} title={options.find(([id])=>id===value)?.[1]}><Icon name="filter"/>{select}</span>:<FloatingLabel caption={<>Сортировка</>}>{select}</FloatingLabel>
}
