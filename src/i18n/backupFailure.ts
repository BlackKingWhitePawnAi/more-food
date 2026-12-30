import {BackupError} from '../infrastructure/backup/format'
import {message,type MessageInput} from './message'

export type BackupErrorContext='raw'|'file'|'restore'
/** Validation path and unknown field identity stay original; only the
 * surrounding reader-facing explanation is translated. */
export function backupFailureMessage(error:unknown,context:BackupErrorContext='raw'):MessageInput{
 const details=error instanceof BackupError?error.details:undefined
 if(details){
  if('value' in details)return message(`backup.failure.${context}.${details.kind}`,{path:details.path,value:details.value})
  if('path' in details)return message(`backup.failure.${context}.${details.kind}`,{path:details.path})
  return message(`backup.failure.${context}.${details.kind}`)
 }
 if(!(error instanceof Error))return message(`backup.failure.${context}.unknown`)
 return context==='raw'?error.message:message(context==='file'?'backup.fileRejected':'backup.restoreFailed',{error:error.message})
}
