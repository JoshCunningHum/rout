<script setup lang="ts">
// Importing a space would lose something of the one that is there.
const { question } = useSpaceFiles()

// Stays while the dialog closes.
const shown = shallowRef(question.value)
watch(question, (asked) => {
  if (asked) shown.value = asked
})

const versions = (count: number) => count ? `version ${count}` : 'a version that was never exported'

const reason = computed(() => {
  if (!shown.value) return ''
  const { reason, mine, theirs } = shown.value
  if (reason === 'older') return `The file has version ${theirs}, which is older than yours, version ${mine}.`
  if (reason === 'apart') return `The file has version ${theirs} and you have version ${mine}, but they were changed separately.`
  return `The file has version ${theirs}. You have ${versions(mine)}${mine ? ', with changes since then' : ''}.`
})
</script>

<template>
  <UModal
    :open="!!question"
    :title="`${shown?.name} is there already`"
    :description="reason"
    :ui="{ footer: 'justify-end' }"
    @update:open="question?.answer('cancel')"
  >
    <template #body>
      <p class="text-sm text-muted">
        <strong class="font-medium text-highlighted">Replace mine</strong> can't be undone.
        <strong class="font-medium text-highlighted">Keep both</strong> adds the file as a separate space.
      </p>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        @click="question?.answer('cancel')"
      />
      <UButton
        label="Replace mine"
        color="error"
        variant="subtle"
        @click="question?.answer('replace')"
      />
      <UButton
        label="Keep both"
        @click="question?.answer('both')"
      />
    </template>
  </UModal>
</template>
