<script setup lang="ts">
// A color, picked or typed.
const props = defineProps<{
  value: string
  // Whether a formula that gives a color works too.
  formula?: boolean
  placeholder?: string
}>()
const emit = defineEmits<{ edit: [color: string], done: [] }>()

const { pick } = useScreenPicker()

async function pickOnScreen() {
  const picked = await pick({ kind: 'color' })
  if (picked?.kind !== 'color') return
  emit('edit', picked.color)
  emit('done')
}

const isColor = computed(() => /^#[\da-f]{6}$/i.test(props.value.trim()))
const color = computed(() => isColor.value ? props.value.trim() : '#ffffff')

function onPick(next: string | undefined) {
  if (next && next.toLowerCase() !== props.value.toLowerCase()) emit('edit', next.toLowerCase())
}
</script>

<template>
  <UFieldGroup class="w-full">
    <UPopover
      :content="{ align: 'start' }"
      @update:open="!$event && emit('done')"
    >
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        aria-label="Pick a color"
      >
        <span
          class="block size-4 rounded-sm ring ring-accented"
          :style="{ background: isColor ? color : 'transparent' }"
        />
      </UButton>
      <template #content>
        <UColorPicker
          :model-value="color"
          class="p-3"
          @update:model-value="onPick"
        />
      </template>
    </UPopover>
    <DetailsFormula
      v-if="formula"
      :value="value"
      :rule="{ type: 'color' }"
      :placeholder="placeholder ?? '#ff8800'"
      @edit="emit('edit', $event)"
    />
    <DetailsText
      v-else
      :value="value"
      code
      placeholder="#ff8800"
      @edit="emit('edit', $event)"
    />
    <UButton
      icon="i-lucide-pipette"
      size="sm"
      color="neutral"
      variant="outline"
      aria-label="Pick a color on the screen"
      title="Pick a color on the screen"
      @click="pickOnScreen"
    />
  </UFieldGroup>
</template>
