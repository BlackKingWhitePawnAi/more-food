import type {IconName} from '../app/Icon'
import {messageIdentity,type MessageInput} from '../i18n/message'
export type NotificationTone = 'success' | 'info' | 'error'
export type NoticeAction = {label:MessageInput;icon?:IconName;onSelect:()=>void|false|Promise<void|false>;incidentId?:string;actionKey?:string;dismissOnSelect?:boolean}
export type Notice = {id:number;message:MessageInput;tone:NotificationTone;action?:NoticeAction}
export const NOTICE_DURATION=4500
export const NOTICE_LIMIT=3

/** Oldest first, append only; errors never evict a transient or another error.
 * Attach an action to an existing identical notice without announcing it again. */
export function enqueueNotice(queue:readonly Notice[],notice:Notice):Notice[] {
  const duplicate=queue.find(item=>messageIdentity(item.message)===messageIdentity(notice.message)&&item.tone===notice.tone&&item.action?.actionKey===notice.action?.actionKey)
  if(duplicate)return queue.map(item=>item===duplicate&&!item.action&&notice.action?{...item,action:notice.action}:item)
  return [...queue,notice]
}

/** Select the newest contiguous set. Hidden rows retain their remaining lifetime.
 * The single newest row can scroll inside the bounded host if exceptionally tall. */
export function visibleNoticeCount(heights:readonly number[],available:number,gap:number,indicatorHeight:number){
  if(!heights.length)return 0
  let total=0,count=0
  for(let i=heights.length-1;i>=0&&count<NOTICE_LIMIT;i--){
    total+=heights[i]!+(count?gap:0)
    const hasHidden=i>0
    if(count&&total+(hasHidden?indicatorHeight+gap:0)>available)break
    count++
  }
  return count
}
