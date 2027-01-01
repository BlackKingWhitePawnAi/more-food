import {CatalogueError,type CatalogueFailureReason} from '../domain/catalogue/validation'
import {message,type MessageDescriptor} from './message'

const fields:Partial<Record<CatalogueFailureReason,string>>={
 gtinLength:'gtin',gtinCheck:'gtin',gtinDuplicate:'gtin',
 ingredientName:'name',productName:'name',ingredientRequired:'ingredientId',
 densityPositive:'density',weightPositive:'weight',packageQuantity:'qty',wholePackage:'qty',positiveMilli:'qty',
 purchaseStepQuantity:'step',wholePurchaseStep:'step',loosePurchaseStep:'step',
 conversionRequired:'unit',looseBaseUnit:'unit',baseUnitImmutable:'unit',ingredientIdentity:'unit',
 shelfLife:'shelfLife',nutritionBasis:'basis',photoTypeSize:'photo',photoMismatch:'photo',photoDuplicate:'photo',photoMissing:'photo',offPhotoProvenance:'photo',offPhotoLinkOnly:'photo',
}
export function catalogueFailureMessage(error:unknown):MessageDescriptor|undefined{
 return error instanceof CatalogueError&&error.reason?message(`catalogue.failure.${error.reason}`):undefined
}
export function catalogueFailureField(error:unknown):string|undefined{
 return error instanceof CatalogueError?(error.field??(error.reason?fields[error.reason]:undefined)):undefined
}
