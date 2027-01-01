import {NotificationValidationError} from '../domain/notifications'
import {message,type MessageDescriptor} from './message'
export function notificationFailureMessage(error:unknown):MessageDescriptor|undefined{
 return error instanceof NotificationValidationError?message(`notifications.validation.${error.reason}`):undefined
}
