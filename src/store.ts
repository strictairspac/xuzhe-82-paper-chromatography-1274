import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { workspace } from './core/state'
import { cardDesk } from './core/card-desk'

export const useWorkspace = defineStore('workspace', () => {
  const state = shallowRef(workspace.state())
  workspace.subscribe(() => { state.value = workspace.state() })
  return { state }
})

export const useCardDesk = defineStore('card-desk', () => {
  const state = shallowRef(cardDesk.state())
  cardDesk.subscribe(() => { state.value = cardDesk.state() })
  return { state }
})

export { workspace }
export { cardDesk }
