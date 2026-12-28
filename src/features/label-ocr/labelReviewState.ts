import type { LabelAmount, LabelDraft, LabelNutritionBasis, LabelNutrients } from '../../domain/label/parser'
import type { ProductField } from '../../domain/catalogue/types'
import { reviewText } from './reviewForm'

const groups = {
  name: ['name'],
  brand: ['brand'],
  composition: ['composition'],
  package: ['нетто', 'netUnit'],
  nutrition: ['basis', 'размер порции', 'servingUnit', 'kcal', 'proteinG', 'fatG', 'carbsG'],
} as const

export type ReviewGroup = keyof typeof groups
export type ReviewControl = (typeof groups)[ReviewGroup][number]
export type ReviewValues = Record<ReviewControl, string>

export interface Evidence {
  photoId: string
  rawText: string
  blockIds: readonly string[]
  derived?: boolean
}

export interface ReviewSelection {
  values: Partial<ReviewValues>
  manual: readonly ReviewControl[]
  evidence?: Evidence
  optionId?: string
  preparation?: 'dry' | 'prepared'
}

export type ReviewSelections = Partial<Record<ReviewGroup, ReviewSelection>>

export function confirmDiscardLabel(dirty: boolean) {
  return !dirty || window.confirm('Закрыть распознавание и отменить изменения?')
}

const strings = (value: string | number | null | undefined) => value == null ? '' : String(value)

export function packageValues(net: LabelAmount | null): Pick<ReviewValues, 'нетто' | 'netUnit'> {
  return { 'нетто': strings(net?.value), netUnit: net?.unit ?? 'g' }
}

export function nutritionValues(basis: LabelNutritionBasis | null, serving: LabelAmount | null, nutrients: LabelNutrients) {
  const measuredServing = serving?.unit === 'g' || serving?.unit === 'ml' ? serving : null
  return {
    basis: strings(basis),
    'размер порции': strings(measuredServing?.value),
    servingUnit: measuredServing?.unit ?? '',
    kcal: strings(nutrients.kcal), proteinG: strings(nutrients.proteinG),
    fatG: strings(nutrients.fatG), carbsG: strings(nutrients.carbsG),
  }
}

export function reviewValues(draft: LabelDraft, selections: ReviewSelections): ReviewValues {
  return Object.assign({
    name: strings(draft.name), brand: strings(draft.brand), composition: strings(draft.composition),
    ...packageValues(draft.net), ...nutritionValues(draft.basis, draft.serving, draft.nutrients),
  }, ...Object.values(selections).map(selection => selection.values))
}

export function groupForControl(control: string): ReviewGroup | undefined {
  return (Object.keys(groups) as ReviewGroup[]).find(group => groups[group].some(name => name === control))
}

export function readGroup(data: FormData, group: ReviewGroup): Partial<ReviewValues> {
  return Object.fromEntries(groups[group].map(name => [name, reviewText(data, name)]))
}

const productFields: Record<ReviewControl, ProductField> = {
  name: 'name', brand: 'brand', composition: 'composition', 'нетто': 'package', netUnit: 'package',
  basis: 'basis', 'размер порции': 'basis', servingUnit: 'basis',
  kcal: 'kcal', proteinG: 'proteinG', fatG: 'fatG', carbsG: 'carbsG',
}

export function manualProductFields(selections: ReviewSelections): ProductField[] {
  return [...new Set(Object.values(selections).flatMap(selection => selection.manual.map(control => productFields[control])))]
}
