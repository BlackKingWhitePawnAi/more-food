/** Strict portable v2 export contract. Used by verification/analysis, not
 * imported by the application logger or added to its camera hot path. */
import {z} from 'zod'
import {diagnosticActions,diagnosticContextFields,diagnosticErrorMessages,type DiagnosticContext} from './journal'
const id=z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
const sha=z.string().regex(/^[0-9a-f]{40}$/)
const version=z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)
const stamp=z.iso.datetime()
const count=z.number().int().nonnegative()
const code=z.enum(['aborted','permission_denied','storage_unavailable','timeout','network','invalid','unavailable','unknown','INSUFFICIENT_STOCK','NOT_FOUND','INVALID_STATE','INVALID_DATE','INVALID_RECIPE','CONFLICT'])
const errorType=z.enum(['AbortError','NotAllowedError','SecurityError','QuotaExceededError','DatabaseClosedError','InvalidStateError','TransactionInactiveError','ConstraintError','BulkError','TimeoutError','NetworkError','DataError','ValidationError','ZodError','CatalogueError','RecipeError','ShareError','BackupError','VenueSearchError','TypeError','RangeError','ReferenceError','BusinessRuleError','DiagnosticFailure','Error'])
const frame=z.strictObject({module:z.enum(['planning','catalogue','recipes','diagnostics','scanner','vision','ocr','pwa','app','bundle']),line:z.number().int().min(1).max(1000000),column:z.number().int().min(1).max(1000000)})
const error=z.strictObject({code,type:errorType.optional(),message:z.string().max(64),stack:z.array(frame).max(6).optional(),cause:z.strictObject({code,type:errorType.optional()}).optional()})
const context=z.strictObject({
 outcome:z.enum(['found','notFound','notAttempted','detected','noResult','partial','complete','failed','committed','rolledBack','alreadyDone','blocked']).optional(),
 reason:z.enum(['userClosed','modeChanged','barcodeDetected','superseded','timeout','componentUnmount','hidden','actionSelected','permissionDenied','modelError','popupOpened','userCancelled','unknown']).optional(),
 format:z.enum(['gtin','receipt','share','unknown']).optional(),intent:z.enum(['buy','eat','create','addToStock','receipt','edit']).optional(),
 method:z.enum(['GET','POST']).optional(),endpoint:z.enum(['off-product','off-image','poi-search','cities','recipe-json','starter-recipes','starter-normalized','vision-model','vision-worker']).optional(),
 backend:z.enum(['wasm','webgpu','unknown']).optional(),facingMode:z.enum(['user','environment','left','right']).optional(),
 permission:z.enum(['granted','denied','unknown']).optional(),model:z.enum(['union','products','dishes','tesseract','paddle','unknown']).optional(),
 cache:z.enum(['hit','miss','unknown']).optional(),state:z.enum(['checking','ready','waiting','unsupported','unavailable']).optional(),
 transaction:z.enum(['committed','rolledBack','notStarted','notCommitted']).optional(),mode:z.enum(['barcode','food','receipt','share','smart']).optional(),
 network:z.enum(['online','offline','timeout','error','unknown']).optional(),
 ...Object.fromEntries(['width','height','fps','httpStatus','requiredIngredientsCount','missingIngredientsCount','processedFrames','skippedFrames','failedFrames','detectedFrames','confidenceSamples','inferenceMs','confidence','modelsReady','modelsFailed','longTaskCount','longTaskMs','retryAfterSeconds','schemaVersion'].map(k=>[k,z.number().nonnegative().max(604800000).optional()])),
})
export const diagnosticRecordSchema=z.strictObject({
 sourceSchemaVersion:z.union([z.literal(1),z.literal(2)]),timestamp:stamp,category:z.enum(Object.keys(diagnosticActions) as [keyof typeof diagnosticActions,...(keyof typeof diagnosticActions)[]]),
 action:z.string(),status:z.enum(['started','success','rejected','error','cancelled']),level:z.enum(['debug','info','warn','error']),version,
 durationMs:count.optional(),gitCommitSha:sha.optional(),eventId:id.optional(),sessionId:id.optional(),traceId:id.optional(),spanId:id.optional(),parentSpanId:id.optional(),
 route:z.enum(['meal-plan','shopping','recipes','products','analytics','map']).optional(),context:context.optional(),errorCode:code.optional(),error:error.optional(),
}).refine(row=>(diagnosticActions[row.category] as readonly string[]).includes(row.action),'Unknown action for category')
 .refine(row=>row.sourceSchemaVersion===1?!row.eventId&&!row.sessionId&&!row.traceId&&!row.spanId&&!row.gitCommitSha&&!row.context&&!row.route:Boolean(row.eventId&&row.sessionId&&row.traceId&&row.spanId),'Invalid record identity')
 .refine(row=>Object.keys(row.context??{}).every(key=>(diagnosticContextFields[row.category+'.'+row.action]??[]).includes(key as keyof DiagnosticContext)),'Context not allowed for action')
 .refine(row=>row.context?.httpStatus===undefined||Number.isInteger(row.context.httpStatus)&&row.context.httpStatus>=100&&row.context.httpStatus<=599,'Invalid HTTP status')
 .refine(row=>row.context?.confidence===undefined||row.context.confidence<=1,'Invalid confidence')
 .refine(row=>!row.error||row.errorCode===row.error.code&&row.error.message===diagnosticErrorMessages[row.error.code],'Invalid error catalogue entry')
const workerVersion=z.string().regex(/^[0-9a-f]{24}$/).nullable()
export const diagnosticExportSchema=z.strictObject({
 schemaVersion:z.literal(2),windowHours:z.union([z.literal(1),z.literal(24),z.literal(168)]),exportedAt:stamp,mode:z.enum(['basic','debug','performance']),
 app:z.strictObject({appVersion:version,gitCommitSha:sha.nullable(),buildId:sha.nullable(),storageSchemaVersion:z.number().positive().nullable(),visionModels:z.strictObject({dishes:z.string().regex(/^[0-9a-f]{64}$/),products:z.string().regex(/^[0-9a-f]{64}$/)})}),
 runtime:z.strictObject({os:z.enum(['Android','iOS','Windows','macOS','Linux','unknown']),browser:z.enum(['Edge','Samsung Internet','Chrome','Firefox','Safari','unknown']),browserMajor:count.nullable(),mobile:z.boolean(),standalone:z.boolean(),online:z.boolean().nullable(),
  cameraApi:z.boolean(),wasm:z.boolean(),webgpu:z.boolean(),longTasksSupported:z.boolean(),serviceWorker:z.strictObject({state:z.enum(['checking','ready','waiting','unsupported','unavailable']),controlled:z.boolean(),activeBuildSha:sha.nullable(),activeVersion:workerVersion,activeAppVersion:version.nullable().optional(),availableBuildSha:sha.nullable(),availableVersion:workerVersion,availableAppVersion:version.nullable().optional()})}),
 bounds:z.strictObject({retentionHours:z.literal(168),maxRecords:count,maxBytes:count,count,firstTimestamp:stamp.nullable(),lastTimestamp:stamp.nullable(),droppedCount:count,dropCountScope:z.literal('retainedSessions'),
 dropReasons:z.strictObject({expired:count,limit:count,invalid:count,storage:count}),storageErrorCount:count,outsideWindowCount:count,pendingPersistenceCount:count}),
 records:z.array(diagnosticRecordSchema).max(10000),
})
