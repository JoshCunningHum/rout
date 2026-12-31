<script setup lang="ts">
import type { DetailsState } from '~/lib/details'
import { openChannel } from '~/lib/details-channel'

// One node in its own window. The main window owns the graph: this one shows what it sends and sends
// edits back. See composables/use-details-windows.ts.
definePageMeta({ layout: false })

const link = String(useRoute().query.link ?? '')
const connected = ref(false)
// Null while another space is open.
const state = shallowRef<DetailsState | null>(null)
useHead({ title: () => state.value?.title || 'Details' })

const channel = openChannel('details', link, (message) => {
  connected.value = true
  state.value = message.state
})
void channel.ready.then(() => channel.send({ type: 'ready' }))
onBeforeUnmount(channel.close)

defineShortcuts({
  meta_z: () => channel.send({ type: 'edit', edit: { type: 'undo' } }),
  meta_shift_z: () => channel.send({ type: 'edit', edit: { type: 'redo' } })
})
</script>

<template>
  <div class="h-dvh overflow-y-auto bg-muted">
    <DetailsPanel
      v-if="state?.node"
      :state="state"
      @edit="channel.send({ type: 'edit', edit: $event })"
    />
    <p
      v-else-if="connected"
      class="p-3 text-sm text-muted"
    >
      {{ state ? 'This node was deleted. Undo brings it back.' : 'Open its space to edit this node.' }}
    </p>
  </div>
</template>
