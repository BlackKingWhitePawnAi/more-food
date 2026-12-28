import {FloatingLabel} from '../../ui/FloatingLabel'
import type {RecipeSort} from '../../domain/recipes/sorting'
const options:readonly [RecipeSort,string][]=[
 ['source','По умолчанию'],['title:asc','Название: А–Я'],['title:desc','Название: Я–А'],
 ['kcal:asc','Калории: меньше → больше'],['kcal:desc','Калории: больше → меньше'],
 ['proteinG:asc','Белки: меньше → больше'],['proteinG:desc','Белки: больше → меньше'],
 ['fatG:asc','Жиры: меньше → больше'],['fatG:desc','Жиры: больше → меньше'],
 ['carbsG:asc','Углеводы: меньше → больше'],['carbsG:desc','Углеводы: больше → меньше'],
]
export function RecipeSortControl({value,onChange,label='Сортировка рецептов'}:{value:RecipeSort;label?:string;onChange:(sort:RecipeSort)=>void}){
 return <FloatingLabel caption={<>Сортировка</>}><select aria-label={label} value={value} onChange={event=>onChange(event.currentTarget.value as RecipeSort)}>{options.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></FloatingLabel>
}
