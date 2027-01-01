import {VisionFailure} from './pureFailures'
/** Food-101 alphabetical torchvision target order. Display translations are
 * descriptive only, never evidence that a local recipe or ingredient matches. */
export const foodLabels = [
'apple_pie','baby_back_ribs','baklava','beef_carpaccio','beef_tartare','beet_salad','beignets','bibimbap','bread_pudding','breakfast_burrito','bruschetta','caesar_salad','cannoli','caprese_salad','carrot_cake','ceviche','cheese_plate','cheesecake','chicken_curry','chicken_quesadilla','chicken_wings','chocolate_cake','chocolate_mousse','churros','clam_chowder','club_sandwich','crab_cakes','creme_brulee','croque_madame','cup_cakes','deviled_eggs','donuts','dumplings','edamame','eggs_benedict','escargots','falafel','filet_mignon','fish_and_chips','foie_gras','french_fries','french_onion_soup','french_toast','fried_calamari','fried_rice','frozen_yogurt','garlic_bread','gnocchi','greek_salad','grilled_cheese_sandwich','grilled_salmon','guacamole','gyoza','hamburger','hot_and_sour_soup','hot_dog','huevos_rancheros','hummus','ice_cream','lasagna','lobster_bisque','lobster_roll_sandwich','macaroni_and_cheese','macarons','miso_soup','mussels','nachos','omelette','onion_rings','oysters','pad_thai','paella','pancakes','panna_cotta','peking_duck','pho','pizza','pork_chop','poutine','prime_rib','pulled_pork_sandwich','ramen','ravioli','red_velvet_cake','risotto','samosa','sashimi','scallops','seaweed_salad','shrimp_and_grits','spaghetti_bolognese','spaghetti_carbonara','spring_rolls','steak','strawberry_shortcake','sushi','tacos','takoyaki','tiramisu','tuna_tartare','waffles',
] as const
const ru:Partial<Record<typeof foodLabels[number],string>>={
 baby_back_ribs:'Свиные рёбрышки',beef_carpaccio:'Карпаччо из говядины',beef_tartare:'Тартар из говядины',beignets:'Бенье',bibimbap:'Пибимпап',bread_pudding:'Хлебный пудинг',breakfast_burrito:'Буррито на завтрак',bruschetta:'Брускетта',cannoli:'Канноли',caprese_salad:'Капрезе',carrot_cake:'Морковный торт',ceviche:'Севиче',chicken_quesadilla:'Кесадилья с курицей',chocolate_mousse:'Шоколадный мусс',churros:'Чуррос',clam_chowder:'Суп с моллюсками',club_sandwich:'Клаб-сэндвич',crab_cakes:'Крабовые котлеты',creme_brulee:'Крем-брюле',croque_madame:'Крок-мадам',cup_cakes:'Капкейки',deviled_eggs:'Фаршированные яйца',edamame:'Эдамаме',eggs_benedict:'Яйца Бенедикт',escargots:'Улитки по-бургундски',falafel:'Фалафель',filet_mignon:'Филе-миньон',fish_and_chips:'Рыба с картофелем фри',foie_gras:'Фуа-гра',french_onion_soup:'Французский луковый суп',french_toast:'Французские тосты',fried_calamari:'Жареные кальмары',frozen_yogurt:'Замороженный йогурт',garlic_bread:'Чесночный хлеб',gnocchi:'Ньокки',grilled_cheese_sandwich:'Горячий сэндвич с сыром',guacamole:'Гуакамоле',gyoza:'Гёдза',hot_and_sour_soup:'Остро-кислый суп',huevos_rancheros:'Яйца ранчеро',lobster_bisque:'Биск из омара',lobster_roll_sandwich:'Ролл с омаром',macaroni_and_cheese:'Макароны с сыром',miso_soup:'Мисо-суп',nachos:'Начос',oysters:'Устрицы',pad_thai:'Пад-тай',paella:'Паэлья',panna_cotta:'Панна-котта',peking_duck:'Утка по-пекински',pho:'Фо',pork_chop:'Свиная отбивная',poutine:'Путин',prime_rib:'Ростбиф на кости',pulled_pork_sandwich:'Сэндвич с рваной свининой',red_velvet_cake:'Торт Красный бархат',samosa:'Самоса',scallops:'Морские гребешки',seaweed_salad:'Салат из морских водорослей',shrimp_and_grits:'Креветки с кукурузной кашей',spaghetti_bolognese:'Спагетти болоньезе',spaghetti_carbonara:'Спагетти карбонара',spring_rolls:'Спринг-роллы',strawberry_shortcake:'Клубничный бисквит',tacos:'Тако',takoyaki:'Такояки',tuna_tartare:'Тартар из тунца',
 apple_pie:'Яблочный пирог',baklava:'Пахлава',beet_salad:'Свекольный салат',caesar_salad:'Салат Цезарь',cheesecake:'Чизкейк',cheese_plate:'Сырная тарелка',chicken_curry:'Куриное карри',chicken_wings:'Куриные крылышки',chocolate_cake:'Шоколадный торт',donuts:'Пончики',dumplings:'Клецки / изделия из теста',french_fries:'Картофель фри',fried_rice:'Жареный рис',greek_salad:'Греческий салат',grilled_salmon:'Лосось на гриле',hamburger:'Гамбургер',hot_dog:'Хот-дог',hummus:'Хумус',ice_cream:'Мороженое',lasagna:'Лазанья',macarons:'Макаронс',mussels:'Мидии',omelette:'Омлет',onion_rings:'Луковые кольца',pancakes:'Панкейки / блины',pizza:'Пицца',ramen:'Рамен',ravioli:'Равиоли',risotto:'Ризотто',sashimi:'Сашими',steak:'Стейк',sushi:'Суши',tiramisu:'Тирамису',waffles:'Вафли',
}
export type FoodCandidate={id:string;label:string;score:number}
export function candidatesFromLogits(value:unknown):FoodCandidate[]{
  if(!Array.isArray(value)||value.length!==foodLabels.length||value.some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new VisionFailure('unexpectedModelData','Неожиданные данные модели.')
  // Reject nearly flat / uncertain logits rather than forcing three random
  // classes. Internal softmax is a heuristic, not calibrated accuracy.
  const max=Math.max(...value),exp=value.map(score=>Math.exp(score-max)),sum=exp.reduce((a,b)=>a+b,0)
  const ranked=exp.map((score,i)=>({id:foodLabels[i]!,label:ru[foodLabels[i]!]??foodLabels[i]!.replaceAll('_',' '),score:score/sum})).sort((a,b)=>b.score-a.score)
  if(ranked[0]!.score<.6||ranked[0]!.score-ranked[1]!.score<.15)return []
  return ranked.slice(0,3).filter(candidate=>candidate.score>=.1)
}

/** COCO's category IDs (not zero-based contiguous indices); a narrow
 * reviewed food allowlist. Non-food detections cannot become food guesses.
 * 0.65 is a conservative experimental score gate, not a calibrated probability. */
const cocoFood:Record<number,{id:string;label:string}>={
 52:{id:'banana',label:'Банан'},53:{id:'apple',label:'Яблоко'},54:{id:'sandwich',label:'Сэндвич'},
 55:{id:'orange',label:'Апельсин'},56:{id:'broccoli',label:'Брокколи'},57:{id:'carrot',label:'Морковь'},
 58:{id:'hot_dog',label:'Хот-дог'},59:{id:'pizza',label:'Пицца'},60:{id:'donut',label:'Пончик'},61:{id:'cake',label:'Торт'},
}
type Detection={classId:number;score:number;box:[number,number,number,number]}
const detectionScoreThreshold=.65
function iou(a:Detection['box'],b:Detection['box']){
 const area=(x:Detection['box'])=>(x[2]-x[0])*(x[3]-x[1])
 const intersection=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]))
 return intersection/(area(a)+area(b)-intersection)
}
export function candidatesFromDetections(value:unknown):FoodCandidate[]{
 if(!Array.isArray(value)||value.length>100)throw new VisionFailure('unexpectedDetectorData','Неожиданные данные детектора.')
 const valid:Detection[]=value.map(raw=>{
   if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==3||!Object.hasOwn(raw,'classId')||!Object.hasOwn(raw,'score')||!Object.hasOwn(raw,'box'))throw new VisionFailure('unexpectedDetectorData','Неожиданные данные детектора.')
   const {classId,score,box}=raw as Record<string,unknown>
   if(typeof classId!=='number'||!Number.isInteger(classId)||classId<1||classId>90||typeof score!=='number'||!Number.isFinite(score)||score<0||score>1||!Array.isArray(box)||box.length!==4||box.some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new VisionFailure('unexpectedDetectorData','Неожиданные данные детектора.')
   const clipped=box.map(v=>Math.max(0,Math.min(1,v as number))) as Detection['box']
   return {classId,score,box:clipped}
 })
 const accepted:Detection[]=[]
 for(const candidate of valid.sort((a,b)=>b.score-a.score)){
   const [top,left,bottom,right]=candidate.box
   if(!cocoFood[candidate.classId]||candidate.score<detectionScoreThreshold||bottom<=top||right<=left||(bottom-top)*(right-left)<.01)continue
   if(accepted.some(other=>other.classId===candidate.classId||iou(other.box,candidate.box)>.5))continue
   accepted.push(candidate)
   if(accepted.length===3)break
 }
 return accepted.map(d=>({...cocoFood[d.classId]!,score:d.score}))
}
