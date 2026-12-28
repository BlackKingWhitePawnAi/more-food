import {useEffect,useState} from 'react'
import {loadReadyRecipes} from '../../infrastructure/recipe-templates/load'

export function useReadyStarterCatalog(){
 const [data,setData]=useState<Awaited<ReturnType<typeof loadReadyRecipes>>>()
 const [error,setError]=useState('')
 const [attempt,setAttempt]=useState(0)
 useEffect(()=>{
   const controller=new AbortController()
   void loadReadyRecipes(controller.signal).then(value=>{if(!controller.signal.aborted)setData(value)}).catch(problem=>{
     if(!controller.signal.aborted)setError(problem instanceof Error?problem.message:'Не удалось загрузить готовые рецепты.')
   })
   return ()=>controller.abort()
 },[attempt])
 return {data,error,retry:()=>{setError('');setAttempt(n=>n+1)}}
}
