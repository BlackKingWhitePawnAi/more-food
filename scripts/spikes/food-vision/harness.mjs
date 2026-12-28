let worker,pending,sequence=0
export function request(type){
 if(pending)return Promise.reject(Error('busy'))
 worker??=new Worker('./runtime-worker.mjs',{type:'module'})
 return new Promise((resolve,reject)=>{
  const id=++sequence,timer=setTimeout(()=>{terminate();reject(Error('timeout'))},45000)
  pending={reject,timer}
  worker.onmessage=({data})=>{
   if(data.id!==id)return
   clearTimeout(timer);pending=undefined
   if(data.error)reject(Error(data.error));else resolve(data.result)
  }
  worker.onerror=event=>{clearTimeout(timer);pending=undefined;reject(Error(event.message))}
  worker.postMessage({id,type})
 })
}
export function terminate(){
 worker?.terminate();worker=undefined
 if(pending){clearTimeout(pending.timer);pending.reject(Error('cancelled'));pending=undefined}
}
