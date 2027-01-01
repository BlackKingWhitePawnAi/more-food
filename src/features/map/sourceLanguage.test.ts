import 'fake-indexeddb/auto'
import {expect,it,vi} from 'vitest'
import Dexie from 'dexie'
import {MoreFoodDatabase} from '../../infrastructure/catalogue/repository'
import {VenueRepository,RestaurantRecipeRepository,hashMenuRawText} from '../../infrastructure/venues/repository'
import {OriginalTextStorage} from '../../i18n/free-text/storage'
import {annotateSavedVenue,annotateCommittedMenu,type MenuTextWriter} from './sourceLanguage'
import type {RestaurantRecipeDraft} from '../../domain/venues'

const now='2026-12-27T09:00:00.000Z'
it('does not annotate a pre-existing venue returned after concurrent OSM discovery',async()=>{
 const db=new MoreFoodDatabase('venue-annotation-'+crypto.randomUUID()),metadataName='venue-meta-'+crypto.randomUUID(),meta=new OriginalTextStorage(metadataName)
 try{
  const repo=new VenueRepository(db,()=>now),existing={id:'old',name:'Existing cafe',kind:'cafe' as const,source:'osm' as const,sourceId:'node/123',sourceUrl:'https://www.openstreetmap.org/node/123',favorite:false,lat:0,lng:0}
  await repo.save(existing)
  const ref={kind:'venue',id:existing.id,field:'name'} as const
  const submitted={...existing,id:'new',name:'Nouveau café'}
  const saved=await repo.save(submitted)
  expect(saved.id).toBe(existing.id)
  const writer=vi.fn((id:string,texts:{name:string})=>meta.set({kind:'venue',id,field:'name'},texts.name,'fr'))
  expect(await annotateSavedVenue(submitted,saved,writer)).toBe(true)
  expect(writer).not.toHaveBeenCalled()
  expect(await meta.read(ref,existing.name)).toBeUndefined()
  expect(await repo.list()).toHaveLength(1)
  expect(await annotateSavedVenue({id:saved.id,name:'wrong text'},saved,writer)).toBe(true)
  expect(writer).not.toHaveBeenCalled()
  const manual=await repo.save({...existing,id:'manual',source:'manual',sourceId:undefined,sourceUrl:undefined,name:'Nom'})
  expect(await annotateSavedVenue(manual,manual,writer)).toBe(true)
  expect(await meta.read({kind:'venue',id:'manual',field:'name'},'Nom')).toBe('fr')
 }finally{meta.close();await db.delete();await Dexie.delete(metadataName)}
})

it('annotates exactly newly committed mutations, ignores duplicate idempotent import and keeps unchanged dish',async()=>{
 const db=new MoreFoodDatabase('import-annotation-'+crypto.randomUUID()),metadataName='import-meta-'+crypto.randomUUID(),meta=new OriginalTextStorage(metadataName)
 try{
  const venues=new VenueRepository(db,()=>now),repo=new RestaurantRecipeRepository(db,()=>now)
  await venues.save({id:'v',name:'Cafe',kind:'cafe',source:'manual',favorite:false,lat:0,lng:0})
  const draft:RestaurantRecipeDraft={id:'r',title:'Dish',sourceKind:'restaurant',venueId:'v',servings:1,compositionReviewed:false,items:[]}
  const kept=await repo.save({...draft,id:'keep',title:'Kept'})
  const rawText='Menu',input={id:'import',venueId:'v',requestKey:'key',method:'text' as const,sourceHash:await hashMenuRawText(rawText),rawText,selections:[{draft,action:'create' as const},{draft:{...draft,id:'keep',title:'Kept'},action:'keep' as const,expectedUpdatedAt:kept.updatedAt}]}
  const [a,b]=await Promise.all([repo.commitImportWithOutcome(input),repo.commitImportWithOutcome(input)])
  const fresh=a.status==='committed'?a:b,duplicate=a.status==='existing'?a:b
  expect(fresh.status).toBe('committed');expect(duplicate.status).toBe('existing')
  if(fresh.status!=='committed')throw Error('expected committed transaction')
  expect(fresh.changed.map(x=>x.id)).toEqual(['r'])
  const writer=(locale:string):MenuTextWriter=>d=>meta.set({kind:'menu',id:d.id,field:'title'},d.title,locale)
  const rawWriter=(locale:string)=>(id:string,texts:{text:string})=>meta.set({kind:'menu',id,field:'text'},texts.text,locale)
  const keptWriter=vi.fn(writer('de'))
  expect(await annotateCommittedMenu(fresh,new Map([['r',writer('en')],['keep',keptWriter]]),rawWriter('en'))).toBe(true)
  const replayWriter=vi.fn(writer('fr')),replayRaw=vi.fn(rawWriter('fr'))
  expect(await annotateCommittedMenu(duplicate,new Map([['r',replayWriter]]),replayRaw)).toBe(true)
  expect(keptWriter).not.toHaveBeenCalled();expect(replayWriter).not.toHaveBeenCalled();expect(replayRaw).not.toHaveBeenCalled()
  expect(await meta.read({kind:'menu',id:'r',field:'title'},'Dish')).toBe('en')
  expect(await meta.read({kind:'menu',id:'import',field:'text'},rawText)).toBe('en')
  expect(await meta.read({kind:'menu',id:'keep',field:'title'},'Kept')).toBeUndefined()
  expect(await repo.commitImport(input)).toEqual(fresh.receipt)
  expect(await db.menuImports.count()).toBe(1);expect(await db.recipes.count()).toBe(2)
 }finally{meta.close();await db.delete();await Dexie.delete(metadataName)}
})
