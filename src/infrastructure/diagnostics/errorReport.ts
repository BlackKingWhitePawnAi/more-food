import {createTranslator} from '../../i18n/translate'
import type {BuiltInLocale} from '../../i18n/locale'
import {z} from 'zod'
import {diagnosticExportSchema} from './export-schema'
import {INCIDENT_MAX_CHARS,journal,type ErrorCode,type IncidentRef} from './journal'

export const SUPPORT_EMAIL='zyrmenbasyrbajruev@gmail.com'
export {SUPPORT_AGREEMENT,SUPPORT_AGREEMENT_EMAIL_END} from '../../i18n/content/diagnosticsAgreement'
const codes=['aborted','permission_denied','storage_unavailable','timeout','network','invalid','unavailable','unknown','INSUFFICIENT_STOCK','NOT_FOUND','INVALID_STATE','INVALID_DATE','INVALID_RECIPE','CONFLICT'] as const
const incidentRefSchema=z.strictObject({id:z.string().uuid(),at:z.iso.datetime(),code:z.enum(codes)})
const envelopeSchema=z.strictObject({
 formatVersion:z.literal(1),incident:incidentRefSchema.nullable(),windowStart:z.iso.datetime(),windowEnd:z.iso.datetime(),
 truncatedCount:z.number().int().nonnegative(),storageAvailable:z.boolean(),journal:diagnosticExportSchema
})
const canonical=createTranslator('ru')
const description=(t:ReturnType<typeof createTranslator>,code:ErrorCode|null)=>code?t(`errorReport.code.${code}`):t('errorReport.manual')
export interface ErrorReport {
 available:boolean;generatedAt:string;incidentAt:string|null;code:ErrorCode|null;description:string
 windowStart:string|null;windowEnd:string|null;count:number;truncatedCount:number;storageAvailable:boolean
 version:string|null;sha:string|null;filename:string|null;text:string|null;details?:ReportDetails
}
type Envelope=z.infer<typeof envelopeSchema>
type ReportDetails={reportFormatVersion:number;generatedAt:string;incidentTimeUtc:string|null;windowStartUtc:string;windowEndUtc:string;storageAvailable:boolean;truncatedCount:number;primaryError:Envelope['journal']['records'][number]|null;journal:Envelope['journal']}
const filename=(stamp:string)=>'more-food-error-'+stamp.replaceAll(':','-').replace(/\.\d{3}Z$/,'Z')+'.txt'
function unavailable(generatedAt:string,ref?:IncidentRef):ErrorReport{
 const checked=incidentRefSchema.safeParse(ref)
 const incident=checked.success?checked.data:null
 return {available:false,generatedAt,incidentAt:incident?.at??null,code:incident?.code??null,description:description(canonical,incident?.code??null),windowStart:null,windowEnd:null,count:0,truncatedCount:0,storageAvailable:false,version:null,sha:null,filename:null,text:null}
}
function capManual(envelope:Envelope):Envelope{
 // The same conservative bound as incidents. Keep latest safe events;
 // the existing logger's original dropped counters retain their meaning.
 let count=0,size=0
 for(let i=envelope.journal.records.length-1;i>=0;i--){
  const length=JSON.stringify(envelope.journal.records[i]).length+1
  if(size+length>INCIDENT_MAX_CHARS-8192)break
  size+=length;count++
 }
 const original=envelope.journal.records.length,records=envelope.journal.records.slice(original-count)
 envelope.journal.records=records
 envelope.journal.bounds={...envelope.journal.bounds,count,firstTimestamp:records[0]?.timestamp??null,lastTimestamp:records.at(-1)?.timestamp??null}
 envelope.truncatedCount+=original-count
 return envelope
}
/** The persisted snapshot is an untrusted source. Reject unknown/forged
 * fields rather than interpolating raw messages, stack traces or arbitrary URLs. */
export function buildErrorReport(raw:unknown,generatedAt:string,ref?:IncidentRef):ErrorReport{
 try{
  const parsed=envelopeSchema.safeParse(raw)
  if(!parsed.success)return unavailable(generatedAt,ref)
  const value=parsed.data,start=Date.parse(value.windowStart),end=Date.parse(value.windowEnd),generated=Date.parse(generatedAt)
  if(!Number.isFinite(generated)||end>generated||end-start!==3600_000||value.journal.windowHours!==1||value.incident&&value.incident.at!==value.windowEnd)return unavailable(generatedAt,ref)
  if(ref&&(!value.incident||value.incident.id!==ref.id||value.incident.at!==ref.at||value.incident.code!==ref.code))return unavailable(generatedAt,ref)
  const ids=new Set<string>(),records=value.journal.records
  if(records.some((row,i)=>{
   const at=Date.parse(row.timestamp),duplicate=Boolean(row.eventId&&ids.has(row.eventId))
   if(row.eventId)ids.add(row.eventId)
   return at<start||at>end||duplicate||i>0&&records[i-1]!.timestamp>row.timestamp
  }))return unavailable(generatedAt,ref)
  if(value.journal.bounds.count!==records.length||value.journal.bounds.firstTimestamp!==(records[0]?.timestamp??null)||value.journal.bounds.lastTimestamp!==(records.at(-1)?.timestamp??null))return unavailable(generatedAt,ref)
  const primary=value.incident?records.find(row=>row.eventId===value.incident!.id&&row.timestamp===value.incident!.at&&row.status==='error'&&row.errorCode===value.incident!.code):null
  if(value.incident&&!primary)return unavailable(generatedAt,ref)
  if(!value.incident)capManual(value)
  const log=value.journal,incident=value.incident,version=primary?.version??log.app.appVersion,sha=primary?.gitCommitSha??(incident?null:log.app.gitCommitSha)
  const details={reportFormatVersion:1,generatedAt,incidentTimeUtc:incident?.at??null,windowStartUtc:value.windowStart,windowEndUtc:value.windowEnd,
   storageAvailable:value.storageAvailable,truncatedCount:value.truncatedCount,primaryError:primary??null,journal:log}
  return localizeErrorReport({available:true,generatedAt,incidentAt:incident?.at??null,code:incident?.code??null,description:description(canonical,incident?.code??null),windowStart:value.windowStart,windowEnd:value.windowEnd,count:log.records.length,truncatedCount:value.truncatedCount,storageAvailable:value.storageAvailable,version,sha,filename:filename(generatedAt),text:null,details}, 'ru')
 }catch{return unavailable(generatedAt,ref)}
}
// Re-render only the safe frozen report; neither snapshot nor JSON is regenerated.
export function localizeErrorReport(report:ErrorReport,locale:BuiltInLocale):ErrorReport{
 const t=createTranslator(locale),details=report.details
 const result={...report,description:description(t,report.code)}
 if(!report.available||!details)return result
 return {...result,text:[
  t('errorReport.txt.heading'),
  t('errorReport.txt.generated',{value:report.generatedAt}),
  t('errorReport.txt.incident',{value:report.incidentAt??t('errorReport.manualCode')}),
  t('errorReport.txt.window',{start:details.windowStartUtc,end:details.windowEndUtc}),
  t('errorReport.txt.code',{value:report.code??t('errorReport.manualCode')}),
  t('errorReport.txt.version',{version:report.version??t('errorReport.mailUnknown'),sha:report.sha??t('errorReport.mailUnknown')}),
  t('errorReport.txt.events',{value:String(report.count)}),
  t('errorReport.txt.truncated',{value:String(report.truncatedCount)}),
  t('errorReport.txt.storage',{value:report.storageAvailable?t('errorReport.txt.storageOk'):t('errorReport.txt.storagePartial')}),
  ...(report.count===0?[t('errorReport.txt.empty')]:[]),
  t('errorReport.txt.footer'),
  JSON.stringify(details,null,2),''
 ].join('\n')}
}
export function formatDiagnosticUtc(locale:BuiltInLocale,stamp:string){
 return new Intl.DateTimeFormat(locale,{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(stamp))
}
type ReportSource=Pick<typeof journal,'slice'|'incident'>
export function prepareErrorReport(ref?:IncidentRef,source:ReportSource=journal,now=Date.now):ErrorReport{
 const at=now(),generatedAt=new Date(at).toISOString()
 try{
  if(ref)return buildErrorReport(source.incident(ref.id),generatedAt,ref)
  const data=source.slice(at)
  // The normal v2 export remains unchanged; manual TXT also dedupes event IDs.
  const ids=new Set<string>(),records=data.records.filter(row=>{if(!row.eventId)return true;if(ids.has(row.eventId))return false;ids.add(row.eventId);return true})
  return buildErrorReport({formatVersion:1,incident:null,windowStart:new Date(at-3600_000).toISOString(),windowEnd:generatedAt,truncatedCount:0,storageAvailable:data.bounds.storageErrorCount===0,
   journal:{...data,records,bounds:{...data.bounds,count:records.length,firstTimestamp:records[0]?.timestamp??null,lastTimestamp:records.at(-1)?.timestamp??null}}},generatedAt)
 }catch{return unavailable(generatedAt,ref)}
}
/** Localized draft text only. The diagnostic TXT format and stable codes are
 * unchanged in its structured JSON; the caller must explicitly open their own email client. */
export function errorReportMessage(report:ErrorReport,note='',locale:BuiltInLocale='ru'){
 const t=createTranslator(locale),code=report.code??t('errorReport.manualCode')
 const subject=t('errorReport.mailSubject',{code})
 // Only intentional user-entered note goes in the email, never in the TXT.
 // Single fixed recipient and URL-encoded subject/body prevent new headers.
 const supplied=Array.from(note.slice(0,800).trim(),char=>char.length===1&&/[\uD800-\uDFFF]/.test(char)?'�':char).join('')
 const body=[t('errorReport.mailHello'),'',t('errorReport.mailIntro'),'',t('errorReport.mailAction'),supplied||t('errorReport.mailActionHint'),'',t('errorReport.mailActual'),t('errorReport.mailActualHint'),'',t('errorReport.mailExpected'),t('errorReport.mailExpectedHint'),'',t('errorReport.mailIncident',{date:report.incidentAt??t('errorReport.mailManual',{date:report.generatedAt})}),t('errorReport.mailVersion',{version:report.version??t('errorReport.mailUnknown'),sha:report.sha??t('errorReport.mailUnknown')}),t('errorReport.mailCode',{code}),'',
  report.filename?t('errorReport.mailFile',{filename:report.filename}):t('errorReport.mailNoFile'),
  ...(report.filename?[t('errorReport.mailAttach')]:[])].join('\r\n')
 return {subject,body,mailto:'mailto:'+SUPPORT_EMAIL+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body)}
}
export function downloadErrorReport(report:ErrorReport):()=>void{
 if(!report.available||report.text===null||!report.filename)throw new Error('Report unavailable')
 const url=URL.createObjectURL(new Blob([report.text],{type:'text/plain;charset=utf-8'})),anchor=document.createElement('a')
 let revoked=false
 const release=()=>{if(!revoked){revoked=true;URL.revokeObjectURL(url)}}
 try{anchor.href=url;anchor.download=report.filename;document.body.append(anchor);anchor.click()}catch(error){release();throw error}finally{anchor.remove()}
 const timer=window.setTimeout(release,1000)
 return ()=>{window.clearTimeout(timer);release()}
}
