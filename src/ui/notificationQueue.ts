export type NotificationTone = 'success' | 'info' | 'error'
export type Notice = {id:number;message:string;tone:NotificationTone}

/** One current notice; urgent errors preempt transient notices, but never one another. */
export function enqueueNotice(queue:readonly Notice[], notice:Notice): Notice[] {
  if(queue.some(item=>item.message===notice.message&&item.tone===notice.tone))return [...queue]
  if(notice.tone!=='error')return [...queue,notice]
  const current=queue[0]
  const pending=queue.slice(1)
  const errors=pending.filter(item=>item.tone==='error')
  const rest=pending.filter(item=>item.tone!=='error')
  return [...(current?.tone==='error'?[current]:[]),...errors,notice,...rest]
}
