<script setup lang="ts">
import type { Range } from '~/lib/editor/search'

// A text with the letters marked that were searched for.
const props = defineProps<{ text: string, ranges?: readonly Range[] }>()

const pieces = computed(() => {
  const result: { text: string, isMatch: boolean }[] = []
  let at = 0
  for (const [from, to] of props.ranges ?? []) {
    result.push({ text: props.text.slice(at, from), isMatch: false }, { text: props.text.slice(from, to), isMatch: true })
    at = to
  }
  return [...result, { text: props.text.slice(at), isMatch: false }].filter(({ text }) => text)
})
</script>

<template>
  <span :class="{ matched: ranges?.length }">
    <template
      v-for="({ text: piece, isMatch }, index) in pieces"
      :key="index"
    ><mark v-if="isMatch">{{ piece }}</mark><template v-else>{{ piece }}</template></template>
  </span>
</template>
