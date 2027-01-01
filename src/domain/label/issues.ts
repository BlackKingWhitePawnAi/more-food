export type LabelIssueCode="negativeNet"|"approxNet"|"rangeNet"|"multipack"|"multipleNames"|"guessedName"|"missingName"|"multipleBrands"|"multipleComposition"|"multipleNet"|"frontNet"|"derivedNet"|"missingNet"|"multipleNutrition"|"missingBasis"|"approxEnergy"|"negativeEnergy"|"negativeServing"|"approxServing"|"multipleServing"|"derivedKcal"|"energyMismatch"|"wholePackage"|"columns"|"servingRequired"|"highEnergy"|"highMacros"|"energyEstimate"|"unreadable.proteinG"|"ambiguous.proteinG"|"conflict.proteinG"|"unreadable.fatG"|"ambiguous.fatG"|"conflict.fatG"|"unreadable.carbsG"|"ambiguous.carbsG"|"conflict.carbsG"|"conflict.kJ"|"conflict.kcal"
export type LabelReviewErrorCode="nameRequired"|"netRequired"|"precision"|"nutritionPositive"|"basisRequired"|"servingRequired"|"nutritionRange"
export class LabelIssueCollector {
  private entries=new Map<string,LabelIssueCode>()
  add(code:LabelIssueCode,legacy:string){this.entries.set(legacy,code)}
  get texts():string[]{return [...this.entries.keys()]}
  get codes():LabelIssueCode[]{return [...this.entries.values()]}
}
export class LabelReviewFailure extends Error{
  constructor(readonly reason:LabelReviewErrorCode,message:string){super(message);this.name='LabelReviewFailure'}
}
