<script setup lang="ts">
import { screenText } from '~/lib/nodes/values'

// One of the connected screens. One that was unplugged stays picked.
const props = defineProps<{ value?: string }>()
const emit = defineEmits<{ edit: [name: string] }>()

const { screens, known, refreshScreens } = useScreens()
onMounted(refreshScreens)

const missing = computed(() => known.value && !!props.value && !screens.value.includes(props.value))
const items = computed(() => [...new Set([...screens.value, ...(props.value ? [props.value] : [])])]
  .map(name => ({ value: name, label: screenText(name), icon: 'i-lucide-monitor' })))
</script>

<template>
  <div>
    <USelect
      :model-value="value"
      :items="items"
      placeholder="Pick a screen"
      size="sm"
      class="w-full"
      @update:model-value="emit('edit', $event)"
      @update:open="$event && refreshScreens()"
    />
    <p
      v-if="missing"
      class="mt-1 text-[13px]/4.5 text-muted"
      role="status"
    >
      This screen isn't connected right now.
    </p>
  </div>
</template>
