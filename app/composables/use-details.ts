import type { InjectionKey } from 'vue'
import type { DetailsEdit, DetailsState } from '~/lib/details'

// What the forms share with the fields in them.
export interface DetailsContext {
  readonly state: DetailsState
  edit: (edit: DetailsEdit) => void
}

export const DetailsKey: InjectionKey<DetailsContext> = Symbol('details')

export function provideDetails(state: () => DetailsState, edit: DetailsContext['edit']) {
  provide(DetailsKey, {
    get state() { return state() },
    edit
  })
}

export function useDetails(): DetailsContext {
  const details = inject(DetailsKey)
  if (!details) throw new Error('useDetails() only works inside DetailsPanel or DetailsVariables')
  return details
}
