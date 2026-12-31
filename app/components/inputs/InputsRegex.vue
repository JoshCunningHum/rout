<script setup lang="ts">
import { tryRegex } from '~/lib/regex'

// A regular expression, with a place to try it out.
const props = defineProps<{ value: string, matchCase: boolean }>()
const emit = defineEmits<{ edit: [pattern: string, typing: boolean] }>()

const open = ref(false)
const pattern = ref('')
const sample = useLocalStorage('rout:regex-sample', '')

watch(open, () => pattern.value = props.value)

const result = computed(() => tryRegex(pattern.value, sample.value, props.matchCase))

function use() {
  if (pattern.value !== props.value) emit('edit', pattern.value, false)
  open.value = false
}
</script>

<template>
  <UFieldGroup class="w-full">
    <DetailsText
      :value="value"
      code
      placeholder="HP: \d+"
      @edit="emit('edit', $event, true)"
    />
    <UButton
      icon="i-lucide-regex"
      size="sm"
      color="neutral"
      variant="outline"
      aria-label="Try the pattern"
      title="Try the pattern"
      @click="open = true"
    />
  </UFieldGroup>

  <UModal
    v-model:open="open"
    title="Try the pattern"
    :description="matchCase ? 'Upper and lower case count.' : 'Upper and lower case don\'t matter.'"
    :ui="{ footer: 'justify-end' }"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          label="Pattern"
          :error="result.error"
        >
          <UInput
            v-model="pattern"
            autofocus
            spellcheck="false"
            autocomplete="off"
            class="w-full"
            :ui="{ base: 'font-mono' }"
          />
        </UFormField>
        <UFormField label="Testing text">
          <UTextarea
            v-model="sample"
            :rows="3"
            :maxrows="10"
            autoresize
            spellcheck="false"
            class="w-full"
          />
        </UFormField>

        <section class="space-y-2">
          <h3 class="text-sm font-medium text-default">
            {{ result.matches.length === 1 ? '1 match' : `${result.matches.length} matches` }}
          </h3>
          <p
            v-if="sample"
            class="max-h-40 overflow-y-auto rounded-md p-2 font-mono text-xs wrap-break-word whitespace-pre-wrap text-muted ring ring-default"
          >
            <span
              v-for="(part, index) in result.parts"
              :key="index"
              :class="{ 'rounded-xs bg-primary/25 text-highlighted': part.match }"
            >{{ part.text }}</span>
          </p>
          <ol
            v-if="result.matches.length"
            class="max-h-40 divide-y divide-default overflow-y-auto rounded-md font-mono text-xs ring ring-default"
          >
            <li
              v-for="(match, index) in result.matches"
              :key="index"
              class="flex gap-3 px-2 py-1.5"
            >
              <span class="text-dimmed">{{ index + 1 }}</span>
              <span class="wrap-break-word text-highlighted">{{ match.text }}</span>
              <span
                v-for="(group, number) in match.groups"
                :key="number"
                class="text-muted"
              >{{ number + 1 }}: {{ group }}</span>
            </li>
          </ol>
        </section>

        <UFormField label="Result, the first match">
          <UInput
            :model-value="result.matches[0]?.text ?? ''"
            readonly
            placeholder="Nothing matches"
            class="w-full"
            :ui="{ base: 'font-mono' }"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        @click="open = false"
      />
      <UButton
        label="Use it"
        :disabled="!!result.error"
        @click="use"
      />
    </template>
  </UModal>
</template>
