import {describe, expect, it} from 'vitest';
import {addDays, allocateActualStock, buildDemand, expandRepeat, planPurchases, weekday, type RecipeForecastMeal, type ForecastProduct, type ForecastStockLot, type PlanningInput} from './index';
const q=(units:number)=>units*1000;
const MON='2026-12-28', TUE='2026-12-29', WED='2026-12-30', THU='2026-12-31', FRI='2027-01-01', SAT='2027-01-02', SUN='2027-01-03';
const product=(id:string, packageQty:number, shelfLifeDays?:number):ForecastProduct => ({id,ingredientId:id,unit:'g',purchaseMode:'packaged',packageQty:q(packageQty),...(shelfLifeDays===undefined?{}:{shelfLifeDays})});
const meal=(date:string,id:string,ingredients:Record<string,number>,overrides:Partial<RecipeForecastMeal>={}):RecipeForecastMeal=>({id,date,recipeId:'r-'+id,cookServings:2,eatServings:2,status:'planned',snapshot:{servings:2,items:Object.entries(ingredients).map(([id,qty])=>({ingredientId:id,productId:id,normalizedQty:q(qty),normalizedUnit:'g'}))},...overrides});
const lot=(id:string, productId:string, qty:number,purchasedOn=MON,expiresOn?:string):ForecastStockLot=>({id,productId,remainingQty:q(qty),unit:'g',purchasedOn,...(expiresOn?{expiresOn}:{}),state:'active'});
const fixture:PlanningInput={start:MON,end:SUN,products:[product('chicken',500,7),product('buckwheat',800,90),product('oil',460,90),product('salt',500,365)],stock:[],meals:[MON,TUE,FRI,SAT].map((date,i)=>meal(date,`m${i}`,{chicken:500,buckwheat:80,oil:10,salt:5}))};
const final=(input:PlanningInput)=>planPurchases(input).days.at(-1)!;

describe('local dates and demand',()=>{
  it('uses YYYY-MM-DD arithmetic across leap/year and DST transitions',()=>{
    expect(addDays('2024-02-28',1)).toBe('2024-02-29'); expect(addDays(THU,1)).toBe(FRI);
    expect(addDays('2026-03-29',1)).toBe('2026-03-30'); expect(weekday(MON)).toBe(1);expect(weekday(SUN)).toBe(7);
    expect(()=>addDays('2026-02-30',1)).toThrow();
  });
  it('expands four distinct independent planned meals and copies snapshots',()=>{
    const source=fixture.meals[0]!;
    if(source.directProduct||source.fromOutsideStock)throw new Error("Expected recipe fixture");
    const template={recipeId:source.recipeId,cookServings:source.cookServings,eatServings:source.eatServings,snapshot:source.snapshot};
    const events=expandRepeat({start:MON,end:SUN,weekdays:[1,2,5,6],template,idPrefix:'x'});
    expect(events.map(e=>e.date)).toEqual([MON,TUE,FRI,SAT]);expect(new Set(events.map(e=>e.id)).size).toBe(4);
    expect(events[0]!.snapshot.items).not.toBe(events[1]!.snapshot.items);
    expect(events.every(e=>e.status==='planned')).toBe(true);
  });
  it('scales frozen raw ingredients by cooking servings, ignores cooked/skipped/eat-only',()=>{
    const res=buildDemand({...fixture,meals:[meal(MON,'cook',{chicken:500},{cookServings:1,eatServings:0}),meal(TUE,'left',{chicken:500},{cookServings:0,eatServings:1,batchId:'batch'}),meal(WED,'old',{chicken:500},{status:'cooked'}),meal(FRI,'skip',{chicken:500},{status:'skipped'}),meal(MON,'other',{chicken:250},{cookServings:2})]});
    expect(res.demand).toHaveLength(1);expect(res.demand[0]?.quantity).toBe(q(500));expect(res.demand[0]?.mealIds).toEqual(['cook','other']);
  });
  it('warns explicitly about missing product, wrong unit, unknown qty and ingredient mismatch',()=>{
    const res=buildDemand({...fixture,meals:[meal(MON,'invalid',{}, {snapshot:{servings:2,items:[{ingredientId:'x',normalizedQty:q(10),normalizedUnit:'g'},{ingredientId:'x',productId:'gone',normalizedQty:q(10),normalizedUnit:'g'},{ingredientId:'chicken',productId:'chicken',normalizedQty:q(10),normalizedUnit:'ml'},{ingredientId:'oil',productId:'oil',normalizedUnit:'g'},{ingredientId:'oil',productId:'salt',normalizedQty:q(10),normalizedUnit:'g'}]}})]});
    expect(res.warnings.map(x=>x.code)).toEqual(['select-product','unknown-product','incompatible-unit','invalid-quantity','ingredient-mismatch']);expect(res.demand).toEqual([]);
  });
  it('rejects duplicate meal IDs instead of double-counting',()=>{
    expect(()=>buildDemand({...fixture,meals:[fixture.meals[0]!,fixture.meals[0]!]})).toThrow(/Duplicate meal/);
  });
  it('does not silently consume a different branded SKU',()=>{
    const a=product('brand-a',500),b={...product('brand-b',500),ingredientId:'brand-a'};
    const input={...fixture,products:[a,b],stock:[lot('other','brand-b',500)],meals:[meal(MON,'x',{'brand-a':500})]};
    const r=planPurchases(input);expect(r.purchases[0]?.productId).toBe('brand-a');expect(r.days.at(-1)?.remaining['brand-b']).toBe(q(500));
  });
});
describe('ARCHITECTURE section 7.3',()=>{
  it('matches every end-of-day amount and buys chicken on four cooking days only',()=>{
    const r=planPurchases(fixture);
    expect(r.days.map(d=>['chicken','buckwheat','oil','salt'].map(id=>d.remaining[id]!/1000))).toEqual([[0,720,450,495],[0,640,440,490],[0,640,440,490],[0,640,440,490],[0,560,430,485],[0,480,420,480],[0,480,420,480]]);
    expect(r.purchases.filter(x=>x.productId==='chicken').map(x=>[x.date,x.packCount])).toEqual([[MON,1],[TUE,1],[FRI,1],[SAT,1]]);
    expect(r.purchases.filter(x=>x.productId!=='chicken').map(x=>[x.date,x.packCount])).toEqual([[MON,1],[MON,1],[MON,1]]);
    expect(r.warnings).toEqual([]);
  });
  it('combines only demand in Mon/Wed/Fri windows, not Wednesday',()=>{
    const r=planPurchases({...fixture,shoppingWeekdays:[1,3,5]});
    expect(r.purchases.filter(x=>x.productId==='chicken').map(x=>[x.date,x.packCount,x.neededQty])).toEqual([[MON,2,q(1000)],[FRI,2,q(1000)]]);
    expect(r.purchases.filter(x=>x.productId!=='chicken').map(x=>x.date)).toEqual([MON,MON,MON]);
    expect(r.days.at(-1)?.remaining).toEqual({chicken:0,buckwheat:q(480),oil:q(420),salt:q(480)});
  });
  it('uses the existing 160 g until Thursday; purchases one 800 g pack and retains 720 g',()=>{
    const r=planPurchases({start:MON,end:THU,products:[product('buckwheat',800)],stock:[lot('l','buckwheat',160)],meals:[MON,TUE,THU].map((date,i)=>meal(date,`b${i}`,{buckwheat:80}))});
    expect(r.purchases.map(p=>[p.date,p.packCount,p.neededQty])).toEqual([[THU,1,q(80)]]);expect(r.days.at(-1)?.remaining.buckwheat).toBe(q(720));
  });
});
describe('inventory, windows, expiry, and package rounding',()=>{
  it('100g exactly covers 100g, 1001g requires three 500g packs and retains 499g',()=>{
    const base={...fixture,products:[product('x',500)],stock:[lot('l','x',100)],meals:[meal(MON,'x',{x:100})]};
    expect(planPurchases(base).purchases).toEqual([]);expect(final(base).remaining.x).toBe(0);
    const r=planPurchases({...base,stock:[],meals:[meal(MON,'x',{x:1001})]});
    expect(r.purchases[0]?.packCount).toBe(3);expect(r.days.at(-1)?.remaining.x).toBe(q(499));
  });
  it('does not double-use a shared lot or create negative inventory',()=>{
    const r=planPurchases({...fixture,products:[product('x',500)],stock:[lot('l','x',100)],meals:[meal(MON,'a',{x:80}),meal(MON,'b',{x:80})],shoppingWeekdays:[]});
    expect(r.days[0]?.coverage[0]).toMatchObject({needed:q(160),covered:q(100),short:q(60)});expect(r.days[0]?.remaining.x).toBe(0);expect(r.warnings).toContainEqual({code:'buy-earlier',date:MON,productId:'x',qty:q(60),suggestedShoppingDate:MON});
  });
  it('does not buy before allowed day; exposes shortage on the original demand day',()=>{
    const r=planPurchases({...fixture,products:[product('x',500)],stock:[],meals:[meal(MON,'a',{x:80}),meal(TUE,'b',{x:80})],shoppingWeekdays:[2]});
    expect(r.purchases.map(x=>x.date)).toEqual([TUE]);expect(r.days[0]?.coverage[0]?.short).toBe(q(80));
    expect(r.warnings).toContainEqual({code:'buy-earlier',date:MON,productId:'x',qty:q(80),suggestedShoppingDate:MON});
  });
  it('FEFO consumes the earliest known expiry before unknown FIFO; expiry is inclusive',()=>{
    const stock=[lot('unknown','x',100,'2026-12-01'),lot('late','x',100,'2026-12-02',WED),lot('early','x',100,'2026-12-27',MON)];
    const before=JSON.stringify(stock);
    const r=planPurchases({...fixture,products:[product('x',500)],stock,meals:[meal(MON,'a',{x:100}),meal(WED,'b',{x:100})],shoppingWeekdays:[]});
    expect(r.days[1]?.expired.x).toBe(0);expect(r.days[2]?.coverage[0]?.short).toBe(0);expect(r.days[3]?.expired.x).toBe(0);expect(r.days.at(-1)?.remaining.x).toBe(q(100));expect(JSON.stringify(stock)).toBe(before);
  });
  it('never counts expired or discarded lots as usable, warns on expiry',()=>{
    const r=planPurchases({...fixture,products:[product('x',500)],stock:[lot('expired','x',100,'2026-12-25','2026-12-27'),{...lot('discarded','x',100),state:'discarded'}],meals:[meal(MON,'a',{x:100})],shoppingWeekdays:[]});
    expect(r.days[0]?.remaining.x).toBe(0);expect(r.days[0]?.expired.x).toBe(q(100));expect(r.days[0]?.coverage[0]?.short).toBe(q(100));expect(r.warnings).toContainEqual({code:'expired-stock',date:MON,productId:'x',qty:q(100)});
  });
  it('does not request surplus packs that expire before Tuesday; proposes additional shopping day',()=>{
    const r=planPurchases({...fixture,products:[product('x',500,1)],stock:[],meals:[meal(MON,'a',{x:500}),meal(TUE,'b',{x:500})],shoppingWeekdays:[1,3,5]});
    expect(r.purchases.map(x=>[x.date,x.packCount])).toEqual([[MON,1]]);expect(r.days[1]?.coverage[0]?.short).toBe(q(500));
    expect(r.warnings).toContainEqual({code:'expiry-shortage',date:TUE,productId:'x',qty:q(500),suggestedShoppingDate:TUE});
  });
  it('early expiring purchase can preserve longer-lived stock for later demand',()=>{
    const r=planPurchases({...fixture,products:[product('x',500,1)],stock:[lot('existing','x',500,MON,FRI)],meals:[meal(MON,'a',{x:500}),meal(TUE,'b',{x:500})],shoppingWeekdays:[1,3,5]});
    expect(r.purchases.map(x=>[x.date,x.packCount,x.neededBy])).toEqual([[MON,1,TUE]]);expect(r.days[1]?.coverage[0]?.short).toBe(0);expect(r.days[1]?.expired.x).toBe(0);
  });
  it('buys on loose fixed steps and integer pieces, not fake package counts',()=>{
    const loose:ForecastProduct={id:'x',ingredientId:'x',unit:'g',purchaseMode:'loose',purchaseStep:q(50)};
    const r=planPurchases({...fixture,products:[loose],stock:[],meals:[meal(MON,'a',{x:83})]});
    expect(r.purchases[0]).toMatchObject({purchaseQty:q(100),neededQty:q(83)});expect(r.purchases[0]?.packCount).toBeUndefined();
    const pcs:ForecastProduct={id:'x',ingredientId:'x',unit:'pcs',purchaseMode:'loose'};
    const p=planPurchases({...fixture,products:[pcs],stock:[],meals:[meal(MON,'a',{}, {snapshot:{servings:2,items:[{ingredientId:'x',productId:'x',normalizedQty:q(1.5),normalizedUnit:'pcs'}]}})]});
    expect(p.purchases[0]?.purchaseQty).toBe(q(2));expect(p.days[0]?.remaining.x).toBe(q(0.5));
  });
  it('unknown shelf-life warns only for an early buy',()=>{
    const r=planPurchases({...fixture,products:[product('x',500)],stock:[],meals:[meal(TUE,'late',{x:100})],shoppingWeekdays:[1,3,5]});
    expect(r.warnings).toContainEqual({code:'unknown-shelf-life',date:MON,productId:'x'});
  });
  it('reports unresolved package without inventing amount',()=>{
    const r=planPurchases({...fixture,products:[{id:'x',ingredientId:'x',unit:'g',purchaseMode:'packaged'}],stock:[],meals:[meal(MON,'a',{x:100})]});
    expect(r.purchases).toEqual([]);expect(r.warnings.map(w=>w.code)).toEqual(['missing-package','shortage']);
  });
  it('results are deterministic across input ordering and leave input unchanged',()=>{
    const before=JSON.stringify(fixture);const a=planPurchases(fixture);const b=planPurchases({...fixture,products:[...fixture.products].reverse(),meals:[...fixture.meals].reverse()});
    expect(a).toEqual(b);expect(JSON.stringify(fixture)).toBe(before);
  });
  it('rejects invalid date/qty and overlong horizon rather than silently dropping data',()=>{
    expect(()=>planPurchases({...fixture,start:'2026-13-01'})).toThrow();
    expect(()=>planPurchases({...fixture,end:'2029-01-01'})).toThrow();
    expect(()=>planPurchases({...fixture,stock:[lot('bad','chicken',-1)]})).toThrow(/Invalid stock/);
  });
});


describe('actual stock allocation (transaction-friendly dry run)',()=>{
  it('uses FEFO then unknown FIFO in explicit journal line order, expiry inclusive',()=>{
    const stocks=[lot('new-unknown','x',100,MON),lot('late','x',100,'2026-12-01',WED),lot('early','x',100,'2026-12-26',MON),lot('old-unknown','x',100,'2026-11-01')];
    const before=JSON.stringify(stocks);
    const out=allocateActualStock({date:MON,products:[product('x',500)],stock:stocks,requirements:[{productId:'x',unit:'g',quantity:q(250)}]});
    expect(out.ok).toBe(true);
    if(out.ok) {
      expect(out.lines.map(l=>[l.lotId,l.beforeQty,l.afterQty,l.consumedQty])).toEqual([['early',q(100),0,q(100)],['late',q(100),0,q(100)],['old-unknown',q(100),q(50),q(50)]]);
      expect(out.stock.map(l=>l.remainingQty)).toEqual([q(100),0,0,q(50)]);
    }
    expect(JSON.stringify(stocks)).toBe(before);
  });
  it('groups same-stock requirements and produces no changes on multi-product shortage',()=>{
    const stocks=[lot('x','x',200),lot('y','y',100)];const before=JSON.stringify(stocks);
    const out=allocateActualStock({date:MON,products:[product('x',500),product('y',500)],stock:stocks,requirements:[{productId:'x',unit:'g',quantity:q(80)},{productId:'y',unit:'g',quantity:q(80)},{productId:'y',unit:'g',quantity:q(80)}]});
    expect(out).toEqual({ok:false,shortages:[{productId:'y',unit:'g',required:q(160),available:q(100),short:q(60)}]});expect(JSON.stringify(stocks)).toBe(before);
  });
});


describe('reviewed shared quantity and shelf-life edge cases',()=>{
  it('accepts catalogue zero-day shelf-life as same day and reports expiry conflict',()=>{
    const r=planPurchases({...fixture,products:[product('x',500,0)],stock:[],meals:[meal(MON,'x',{x:500}),meal(TUE,'y',{x:500})],shoppingWeekdays:[1]});
    expect(r.purchases[0]?.expiresOn).toBe(MON);expect(r.days[1]?.coverage[0]?.short).toBe(q(500));expect(r.warnings.some(w=>w.code==='expiry-shortage')).toBe(true);
  });
  it('warns when positive tiny scaled demand rounds to zero',()=>{
    const r=buildDemand({...fixture,meals:[meal(MON,'tiny',{}, {cookServings:1,snapshot:{servings:100,items:[{ingredientId:'chicken',productId:'chicken',normalizedQty:1,normalizedUnit:'g'}]}})]});
    expect(r.demand).toHaveLength(0);expect(r.warnings[0]?.code).toBe('invalid-quantity');
  });
  it('uses shared serving precision, not an arbitrary three-decimal restriction',()=>{
    const r=buildDemand({...fixture,meals:[meal(MON,'precise',{chicken:500},{cookServings:0.1234})]});
    expect(r.demand[0]?.quantity).toBe(30850);
  });
  it('warns on next-day consumption from unknown-life previous window leftovers',()=>{
    const r=planPurchases({...fixture,products:[product('x',500)],stock:[],meals:[meal(MON,'x',{x:100}),meal(TUE,'y',{x:100})]});
    expect(r.purchases).toHaveLength(1);expect(r.warnings).toContainEqual({code:'unknown-shelf-life',date:MON,productId:'x'});
  });
});


it('buys whole packages even when confirmed conversion yields fractional piece equivalents',()=>{
  const p:ForecastProduct={id:'x',ingredientId:'x',unit:'pcs',purchaseMode:'packaged',packageQty:q(2.5)};
  const r=planPurchases({...fixture,products:[p],stock:[],meals:[meal(MON,'x',{}, {snapshot:{servings:2,items:[{ingredientId:'x',productId:'x',normalizedQty:q(3),normalizedUnit:'pcs'}]}})]});
  expect(r.purchases[0]?.packCount).toBe(2);expect(r.days[0]?.remaining.x).toBe(q(2));
});

describe('generic ingredient demand without a concrete SKU',()=>{
  it('aggregates scaled gross need by date, ingredient and unit, separate from SKU purchases',()=>{
    const generic={ingredientId:'buckwheat',normalizedQty:q(80),normalizedUnit:'g' as const}
    const events=[
      meal(MON,'mix',{},{cookServings:4,eatServings:1,snapshot:{servings:2,items:[generic,{...generic,normalizedQty:q(10)},{ingredientId:'chicken',productId:'chicken',normalizedQty:q(500),normalizedUnit:'g'}]}}),
      meal(MON,'shared',{},{cookServings:1,snapshot:{servings:2,items:[generic]}}),
      meal(TUE,'other',{},{snapshot:{servings:1,items:[generic,{...generic,normalizedUnit:'ml'}]}}),
      meal(TUE,'left',{},{cookServings:0,eatServings:1,snapshot:{servings:2,items:[generic]}}),
      meal(WED,'skip',{},{status:'skipped',snapshot:{servings:2,items:[generic]}})]
    const result=planPurchases({...fixture,stock:[lot('existing-grain','buckwheat',1000)],meals:events})
    expect(result.ingredientDemand.map(row=>[row.date,row.ingredientId,row.unit,row.quantity,row.mealIds])).toEqual([
      [MON,'buckwheat','g',q(220),['mix','shared']],[TUE,'buckwheat','g',q(160),['other']],[TUE,'buckwheat','ml',q(160),['other']]])
    expect(result.demand.map(row=>[row.productId,row.quantity])).toEqual([['chicken',q(1000)]])
    expect(result.purchases.every(row=>row.productId==='chicken')).toBe(true)
    expect(result.days.at(-1)?.remaining.buckwheat).toBe(q(620))
    expect(result.ingredientNetDemand.map(row=>[row.unit,row.coveredActual,row.short])).toEqual([['g',q(220),0],['g',q(160),0],['ml',0,q(160)]])
    expect(result.warnings.some(w=>w.code==='shortage'&&w.productId==='buckwheat')).toBe(false)
  })
  it('does not invent a SKU with no catalog and warns on invalid quantity or unit',()=>{
    const m=meal(MON,'generic',{},{snapshot:{servings:2,items:[{ingredientId:'grain',normalizedQty:q(100),normalizedUnit:'g'},{ingredientId:'missing',normalizedUnit:'g'},{ingredientId:'badunit',normalizedQty:q(100)},{ingredientId:'tiny',normalizedQty:0,normalizedUnit:'g'}]}})
    const r=planPurchases({...fixture,products:[],stock:[],meals:[m]})
    expect(r.ingredientDemand).toMatchObject([{ingredientId:'grain',quantity:q(100),unit:'g',mealIds:['generic']}])
    expect(r.purchases).toEqual([]);expect(r.demand).toEqual([]);expect(r.days.every(d=>d.coverage.length===0)).toBe(true)
    expect(r.warnings.map(w=>w.code).sort()).toEqual(['incompatible-unit','invalid-quantity','invalid-quantity','select-product'])
  })
})

describe('exact-stock direct reservations in cooking forecast',()=>{
  const direct=(date:string,id:string,quantity:number,lotId='actual')=>({id,date,status:'planned' as const,cookServings:0,eatServings:1,directProduct:{lotId,productId:'chicken',ingredientId:'chicken',quantity:q(quantity),unit:'g' as const},snapshot:{servings:1,items:[{ingredientId:'chicken',productId:'chicken',normalizedQty:q(quantity),normalizedUnit:'g' as const}]}})
  it('protects future direct lot outside horizon; shows reserved physical amount until consumed on exact date',()=>{
    const input:PlanningInput={start:MON,end:TUE,products:[product('chicken',500)],stock:[lot('actual','chicken',800)],meals:[meal(MON,'cook',{chicken:500}),direct(FRI,'eat',500)]}
    const shortHorizon=planPurchases(input)
    expect(shortHorizon.purchases).toMatchObject([{neededQty:q(200),purchaseQty:q(500)}])
    expect(shortHorizon.days.at(-1)?.remaining.chicken).toBe(q(800))
    const longHorizon=planPurchases({...input,end:FRI})
    expect(longHorizon.purchases).toEqual(shortHorizon.purchases)
    expect(longHorizon.days.at(-1)?.remaining.chicken).toBe(q(300))
    expect(longHorizon.days.at(-1)?.coverage).toMatchObject([{needed:q(500),covered:q(500),short:0}])
  })
  it('combines same day cook and direct gross demand without double consumption or invented recipe IDs',()=>{
    const input:PlanningInput={start:MON,end:MON,products:[product('chicken',500)],stock:[lot('actual','chicken',800)],meals:[meal(MON,'cook',{chicken:500}),direct(MON,'eat',300)]}
    const result=planPurchases(input)
    expect(result.demand).toMatchObject([{quantity:q(800),recipeIds:['r-cook'],mealIds:['cook','eat']}])
    expect(result.purchases).toEqual([]);expect(result.days[0]?.remaining.chicken).toBe(0)
    expect(result.days[0]?.coverage).toMatchObject([{needed:q(800),covered:q(800),short:0}])
  })
  it('discarded or expired reserved lot cannot be covered by other stock or new virtual purchase',()=>{
    const input:PlanningInput={start:MON,end:TUE,products:[product('chicken',500)],stock:[{...lot('actual','chicken',300),remainingQty:0,state:'discarded'},lot('other','chicken',800)],meals:[direct(TUE,'eat',300)]}
    const result=planPurchases(input)
    expect(result.purchases).toEqual([]);expect(result.days.at(-1)?.remaining.chicken).toBe(q(800));expect(result.warnings).toMatchObject([{code:'shortage',mealId:'eat',qty:q(300)}])
    const expired=planPurchases({...input,stock:[lot('actual','chicken',300,MON,MON),lot('other','chicken',800)]})
    expect(expired.purchases).toEqual([]);expect(expired.days.at(-1)?.remaining.chicken).toBe(q(800));expect(expired.days.at(-1)?.expired.chicken).toBe(q(300))
  })
})

describe('ingredient net shortages and safe consolidated purchases',()=>{
 const generic=(date:string,id:string,amount=100,ingredientId='chicken')=>meal(date,id,{},{
   snapshot:{servings:2,items:[{ingredientId,normalizedQty:q(amount),normalizedUnit:'g'}]}
 })
 const base:PlanningInput={start:MON,end:SUN,products:[],stock:[],meals:[generic(MON,'mon'),generic(THU,'thu')]}
 it('combines Monday + Thursday only on entered Friday expiry; otherwise conditional or separate',()=>{
   const input={...base,expectedIngredientExpiry:{chicken:FRI}}
   const before=structuredClone(input),result=planPurchases(input)
   expect(result.ingredientNetDemand).toMatchObject([{date:MON,coveredActual:0,short:q(100),additionalShort:q(100)},{date:THU,short:q(100)}])
   expect(result.ingredientPurchaseSuggestions).toMatchObject([{ingredientId:'chicken',quantity:q(200),buyOn:MON,neededBy:THU,dates:[MON,THU],evidence:'entered-date',expiresOn:FRI}])
   expect(result.purchases).toEqual([]);expect(input).toEqual(before)
   expect(planPurchases(base).ingredientPurchaseSuggestions).toMatchObject([{quantity:q(200),evidence:'conditional',dates:[MON,THU]}])
   const tooShort=planPurchases({...base,expectedIngredientExpiry:{chicken:TUE}})
   expect(tooShort.ingredientPurchaseSuggestions).toMatchObject([
     {buyOn:MON,neededBy:MON,quantity:q(100),evidence:'entered-date'},
     {buyOn:THU,neededBy:THU,quantity:q(100),evidence:'insufficient-date'}])
 })
 it('respects existing FEFO stock and leaves no unnecessary extra purchase',()=>{
   const input={...base,products:[product('chicken',500)],stock:[lot('later','chicken',100,MON,FRI),lot('earlier','chicken',100,MON,TUE)]}
   const result=planPurchases(input)
   expect(result.ingredientNetDemand).toMatchObject([{date:MON,coveredActual:q(100),short:0,coveredRequiringProduct:q(100)},{date:THU,coveredActual:q(100),short:0,coveredRequiringProduct:q(100)}])
   expect(result.ingredientPurchaseSuggestions).toEqual([])
   expect(result.days[0]?.remaining.chicken).toBe(q(100))
   expect(result.days.at(-1)?.remaining.chicken).toBe(0)
   expect(result.warnings.filter(w=>w.code==='expired-stock')).toEqual([])
   expect(input.stock.map(l=>l.remainingQty)).toEqual([q(100),q(100)])
 })
 it('distinguishes canonical no-brand stock from conditional SKU coverage without duplicate purchases',()=>{
   const genericProduct:ForecastProduct={id:'generic-ingredient:chicken',ingredientId:'chicken',unit:'g',purchaseMode:'loose',canonicalNoBrand:true}
   const result=planPurchases({...base,products:[genericProduct,product('chicken',500)],stock:[lot('generic','generic-ingredient:chicken',75,MON,MON),lot('brand','chicken',125,MON,FRI)]})
   expect(result.ingredientNetDemand).toMatchObject([{date:MON,coveredActual:q(100),coveredRequiringProduct:q(25),additionalShort:0},{date:THU,coveredActual:q(100),coveredRequiringProduct:q(100),additionalShort:0}])
   expect(result.ingredientPurchaseSuggestions).toEqual([])
   const genericOnly=planPurchases({...base,products:[genericProduct],stock:[lot('generic','generic-ingredient:chicken',200,MON,FRI)]})
   expect(genericOnly.ingredientNetDemand).toMatchObject([{coveredActual:q(100),coveredRequiringProduct:0,additionalShort:0},{coveredActual:q(100),coveredRequiringProduct:0,additionalShort:0}])
 })
 it('excludes expired and wrong ingredient/unit lots; marks actual unknown expiry without pretending guaranteed freshness',()=>{
   const input={...base,products:[product('chicken',500),{...product('other-brand',500),ingredientId:'chicken'},product('different',500)],
     stock:[lot('expired','chicken',100,'2026-12-26','2026-12-27'),lot('unknown','other-brand',70),lot('other','different',999)]}
   const result=planPurchases(input)
   expect(result.ingredientNetDemand).toMatchObject([{coveredActual:q(70),coverageUnknownExpiry:q(70),short:q(30)},{coveredActual:0,short:q(100)}])
   expect(result.ingredientPurchaseSuggestions).toMatchObject([{quantity:q(130),evidence:'conditional'}])
   expect(result.days.at(-1)?.expired.chicken).toBe(q(100))
   expect(result.days.at(-1)?.remaining.different).toBe(q(999))
 })
 it('reserves concrete SKU and future exact-lot demands before generic allocation',()=>{
   const direct={id:'exact',date:FRI,status:'planned' as const,cookServings:0,eatServings:1,directProduct:{lotId:'actual',productId:'chicken',ingredientId:'chicken',quantity:q(100),unit:'g' as const},snapshot:{servings:1,items:[]}}
   const result=planPurchases({...base,products:[product('chicken',100,10)],stock:[lot('actual','chicken',200,MON,SUN)],meals:[...base.meals,meal(THU,'concrete',{chicken:100}),direct]})
   expect(result.purchases).toEqual([])
   expect(result.ingredientNetDemand).toMatchObject([{coveredActual:0,short:q(100)},{coveredActual:0,short:q(100)}])
   expect(result.ingredientPurchaseSuggestions).toMatchObject([{quantity:q(200),evidence:'catalogue'}])
   expect(result.days.at(-1)?.remaining.chicken).toBe(0)
 })
 it('separates actual coverage and residual already suggested pack; avoids duplicate purchases',()=>{
   const result=planPurchases({...base,products:[product('chicken',500,7)],meals:[...base.meals,meal(MON,'concrete',{chicken:300})]})
   expect(result.purchases).toMatchObject([{purchaseQty:q(500),neededQty:q(300)}])
   expect(result.ingredientNetDemand).toMatchObject([{coveredActual:0,short:q(100),coveredProjected:q(100),coveredRequiringProduct:q(100),additionalShort:0},{coveredActual:0,short:q(100),coveredProjected:q(100),coveredRequiringProduct:q(100),additionalShort:0}])
   expect(result.ingredientPurchaseSuggestions).toEqual([])
   expect(result.days.at(-1)?.remaining.chicken).toBe(0)
 })
 it('short catalogue life separates dates and recommends additional day when no permitted purchase can cover',()=>{
   const result=planPurchases({...base,shoppingWeekdays:[1],products:[product('chicken',500,1)]})
   expect(result.ingredientPurchaseSuggestions).toMatchObject([{buyOn:MON,neededBy:MON,quantity:q(100),needsExtraShoppingDay:false,evidence:'catalogue'},{buyOn:THU,neededBy:THU,quantity:q(100),needsExtraShoppingDay:true,evidence:'catalogue'}])
 })
})

describe('optional known-expiry cooked leftover suggestion',()=>{
 it('requires identical frozen recipe and sufficient unreserved actual portions; does not rewrite purchases or meals',()=>{
   const first=meal(MON,'a',{chicken:100},{recipeId:'same',batchId:'a'}),next=meal(TUE,'b',{chicken:100},{recipeId:'same',batchId:'b'})
   const batch={id:'actual',recipeId:'same',snapshot:first.snapshot,remainingServings:2,cookedDate:MON,expiresOn:THU}
   const input:PlanningInput={start:MON,end:SUN,products:[product('chicken',100)],stock:[],meals:[first,next],cookedBatches:[batch]}
   const r=planPurchases(input)
   expect(r.leftoverSuggestions).toEqual([{mealId:'a',batchId:'actual',recipeId:'same',date:MON,servings:2,expiresOn:THU}])
   expect(r.purchases).toEqual(planPurchases({...input,cookedBatches:[]}).purchases)
   expect(planPurchases({...input,cookedBatches:[{...batch,expiresOn:undefined}]}).leftoverSuggestions).toEqual([])
   expect(planPurchases({...input,cookedBatches:[{...batch,snapshot:{...batch.snapshot,servings:1}}]}).leftoverSuggestions).toEqual([])
   expect(planPurchases({...input,meals:[first,next,meal(THU,'reserved',{chicken:100},{recipeId:'same',batchId:'actual',cookServings:0,eatServings:1})]}).leftoverSuggestions).toEqual([])
   expect(planPurchases({...input,meals:[{...first,eatServings:1},{...next,eatServings:0}]}).leftoverSuggestions).toEqual([{mealId:'a',batchId:'actual',recipeId:'same',date:MON,servings:2,expiresOn:THU}])
   expect(planPurchases({...input,meals:[{...first,eatServings:0},{...next,eatServings:0}]}).leftoverSuggestions).toMatchObject([{mealId:'a',servings:2}])
 })
})
