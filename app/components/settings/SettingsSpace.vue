<script setup lang="ts">
import type { SpaceEditor } from '~/composables/use-space-editor'
import { applyEdit, detailsState } from '~/lib/details'
import { readRegion, regionText } from '~/lib/nodes/coordinates'
import { draft, formulaText } from '~/lib/nodes/values'
import type { Picked } from '~/lib/picker/messages'
import type { OverlayPlace, Sought, SpaceOverrides, TextMatch, WindowMatch } from '~/types/space'

// The settings that belong to one space. They're part of its graph, so undo covers them.
const props = defineProps<{ editor: SpaceEditor }>()
const open = defineModel<boolean>('open', { required: true })

const state = computed(() => detailsState(props.editor, null))
provideDetails(() => state.value, edit => edit.type !== 'pickTarget' && edit.type !== 'showPath' && applyEdit(props.editor, edit))

const sections = [
  { id: 'apps', label: 'Apps', icon: 'i-lucide-app-window', keywords: 'windows program triggers only work in' },
  { id: 'unexpected', label: 'Unexpected windows', icon: 'i-lucide-shield-alert', keywords: 'safety stop title allow deny' },
  { id: 'region', label: 'Click region', icon: 'i-lucide-scan', keywords: 'safety area mouse outside' },
  { id: 'overlay', label: 'Overlay', icon: 'i-lucide-picture-in-picture-2', keywords: 'flow running show screen position corner' },
  { id: 'capture', label: 'Screen capture', icon: 'i-lucide-monitor-dot', keywords: 'detection image text pixel picture duplication gdi lag speed' },
  { id: 'log', label: 'Log', icon: 'i-lucide-scroll-text', keywords: 'logs clear empty flow' },
  { id: 'export', label: 'Export', icon: 'i-lucide-upload', keywords: 'file log logs pictures share' }
]

const newTitle = (): TextMatch => ({ compare: 'contains', text: '', matchCase: false })

function setApps(windows: WindowMatch[] | undefined, typing = false) {
  props.editor.setOnlyIn(windows, { mergeKey: typing ? 'onlyIn' : undefined })
}

const unexpected = computed(() => props.editor.overrides.unexpectedWindow)

const MODES = [{ value: 'allow', label: 'Any other window' }, { value: 'deny', label: 'One of these windows' }]

function setUnexpected(value: SpaceOverrides['unexpectedWindow'], typing = false) {
  props.editor.setOverrides({ unexpectedWindow: value }, { mergeKey: typing ? 'unexpectedWindow' : undefined })
}

function setTitles(titles: TextMatch[], typing = false) {
  if (unexpected.value) setUnexpected(titles.length ? { ...unexpected.value, titles } : undefined, typing)
}

const PLACES: { value: OverlayPlace, label: string }[] = [
  { value: 'topLeft', label: 'Top left' },
  { value: 'top', label: 'Top' },
  { value: 'topRight', label: 'Top right' },
  { value: 'bottomLeft', label: 'Bottom left' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'bottomRight', label: 'Bottom right' }
]

const SOUGHT: { value: Sought, label: string }[] = [{ value: 'image', label: 'Images' }, { value: 'text', label: 'Text' }, { value: 'pixel', label: 'Pixels' }]
const WAYS = [{ value: 'standard', label: 'Standard' }, { value: 'duplication', label: 'Desktop Duplication' }]

function setCapture(sought: Sought, way: string) {
  const { [sought]: _, ...others } = props.editor.overrides.capture ?? {}
  const capture = { ...others, ...(way === 'duplication' && { [sought]: 'duplication' as const }) }
  props.editor.setOverrides({ capture: Object.keys(capture).length ? capture : undefined })
}

const region = computed(() => props.editor.overrides.clickRegion)

function setRegion(text: string | undefined, typing = false) {
  props.editor.setOverrides({ clickRegion: text === undefined ? undefined : draft(text) }, { mergeKey: typing ? 'clickRegion' : undefined })
}

function onPick(picked: Picked) {
  if (picked.kind === 'region') setRegion(regionText(picked.box, picked.from))
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    title="Space settings"
    :sections="sections"
  >
    <template #apps>
      <SettingsRow
        label="Only work in some apps"
        note="Triggers do nothing while another window is active."
      >
        <USwitch
          :model-value="!!editor.onlyIn"
          aria-label="Only work in some apps"
          @update:model-value="setApps($event ? [{ exe: { compare: 'equals', text: '', matchCase: false } }] : undefined)"
        />
        <template
          v-if="editor.onlyIn"
          #more
        >
          <InputsWindowMatches
            :value="editor.onlyIn"
            removable
            @edit="setApps"
            @done="editor.seal()"
          />
        </template>
      </SettingsRow>
    </template>

    <template #unexpected>
      <SettingsRow
        label="Stop on an unexpected window"
        note="Running flows stop when it becomes active."
      >
        <USwitch
          :model-value="!!unexpected"
          aria-label="Stop on an unexpected window"
          @update:model-value="setUnexpected($event ? { mode: 'allow', titles: [newTitle()] } : undefined)"
        />
      </SettingsRow>
      <template v-if="unexpected">
        <SettingsRow label="Stop on">
          <USelect
            :model-value="unexpected.mode"
            :items="MODES"
            size="sm"
            class="w-52"
            aria-label="Stop on"
            @update:model-value="setUnexpected({ ...unexpected, mode: $event as 'allow' | 'deny' })"
          />
        </SettingsRow>
        <div class="space-y-2">
          <InputsTextMatch
            v-for="(title, index) in unexpected.titles"
            :key="index"
            :label="unexpected.mode === 'allow' ? 'Allowed title' : 'Title to stop on'"
            :value="title"
            suggest="title"
            @edit="(value, typing) => setTitles(unexpected!.titles.with(index, value), typing)"
            @done="editor.seal()"
            @remove="setTitles(unexpected!.titles.toSpliced(index, 1))"
          />
          <UButton
            label="Add a title"
            icon="i-lucide-plus"
            class="text-sm/4"
            size="sm"
            color="neutral"
            variant="ghost"
            @click="setTitles([...unexpected.titles, newTitle()])"
          />
        </div>
      </template>
    </template>

    <template #region>
      <SettingsRow
        label="Only click inside an area"
        note="Clicks outside it are skipped."
      >
        <USwitch
          :model-value="!!region"
          aria-label="Only click inside an area"
          @update:model-value="setRegion($event ? '' : undefined)"
        />
        <template
          v-if="region"
          #more
        >
          <UFieldGroup class="w-full">
            <DetailsFormula
              :rule="{ type: 'region' }"
              :value="formulaText(region)"
              placeholder="[0, 0, 400, 300]"
              aria-label="Area"
              @edit="setRegion($event, true)"
            />
            <InputsCoordinateButtons
              kind="region"
              :current="readRegion(formulaText(region))"
              @pick="onPick"
            />
          </UFieldGroup>
        </template>
      </SettingsRow>
    </template>

    <template #overlay>
      <SettingsRow
        label="Show when a flow is running"
        note="A small note on the main screen. Clicks go through it."
      >
        <USwitch
          :model-value="!!editor.overrides.overlay"
          aria-label="Show when a flow is running"
          @update:model-value="editor.setOverrides({ overlay: $event ? 'topRight' : undefined })"
        />
      </SettingsRow>
      <SettingsRow
        v-if="editor.overrides.overlay"
        label="Position"
      >
        <USelect
          :model-value="editor.overrides.overlay"
          :items="PLACES"
          size="sm"
          class="w-52"
          aria-label="Position"
          @update:model-value="editor.setOverrides({ overlay: $event as OverlayPlace })"
        />
      </SettingsRow>
    </template>

    <template #capture>
      <SettingsRow
        v-for="{ value, label } in SOUGHT"
        :key="value"
        :label="label"
      >
        <USelect
          :model-value="editor.overrides.capture?.[value] ?? 'standard'"
          :items="WAYS"
          size="sm"
          class="w-52"
          :aria-label="`How to capture the screen for ${label.toLowerCase()}`"
          @update:model-value="setCapture(value, $event)"
        />
      </SettingsRow>
      <p class="text-xs text-muted">
        Desktop Duplication copies less, which can be lighter on a game. Where Windows doesn't allow it, the standard way is used, and the log says so.
      </p>
    </template>

    <template #log>
      <SettingsRow
        label="Clear the log after every flow"
        note="As soon as no flow of this space is running anymore. Errors are cleared too."
      >
        <USwitch
          :model-value="!!editor.overrides.clearLog"
          aria-label="Clear the log after every flow"
          @update:model-value="editor.setOverrides({ clearLog: $event ? true : undefined })"
        />
      </SettingsRow>
    </template>

    <template #export>
      <SettingsRow
        label="Include the log"
        note="With its details and pictures of the screen, which can show private things."
      >
        <USwitch
          :model-value="!editor.overrides.leaveOutLog"
          aria-label="Include the log"
          @update:model-value="editor.setOverrides({ leaveOutLog: $event ? undefined : true })"
        />
      </SettingsRow>
    </template>
  </SettingsDialog>
</template>
