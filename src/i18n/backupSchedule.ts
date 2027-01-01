import type {BuiltInLocale} from './locale'

/** Schedule civil dates/times must not shift with the browser's time zone. */
export function formatBackupScheduleDateTime(locale:BuiltInLocale,date:string,time:string):string{
 const instant=new Date(date+'T'+time+':00Z')
 const dateOptions={timeZone:'UTC',day:'2-digit',month:'2-digit',year:'numeric'} as const
 const timeOptions={timeZone:'UTC',hour:'2-digit',minute:'2-digit'} as const
 // Preserve the established Russian separator rather than the comma
 // inserted by Intl's combined date-time format; English keeps its locale layout.
 return locale==='ru'
  ? instant.toLocaleDateString(locale,dateOptions)+' · '+instant.toLocaleTimeString(locale,timeOptions)
  : instant.toLocaleString(locale,{...dateOptions,...timeOptions})
}
