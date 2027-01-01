export type PhotoFailureReason='invalidPhoto'|'imageRead'|'largePhoto'|'invalidDimensions'|'largeCrop'|'photoProcessing'|'previewUnavailable'|'processingUnavailable'|'regionLarge'|'waitCamera'|'saveFrame'
export class PhotoFailure extends Error {
  constructor(readonly reason:PhotoFailureReason,message:string){super(message);this.name='PhotoFailure'}
}
