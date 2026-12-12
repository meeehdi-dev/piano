<script setup lang="ts">
import type { ChatDialog } from '#shared/types/chat'
import { buildAnswers, decodeDraft, encodeDraft, OTHER, type Pick, type Sel } from '#shared/utils/questionnaire'

const props = defineProps<{
  requestId: string
  questions: NonNullable<ChatDialog['questionnaire']>
  busy?: boolean
  first?: boolean
}>()
const emit = defineEmits<{ answer: [body: { value?: string; cancelled?: true }] }>()

const n = computed(() => props.questions.length)
const multi = computed(() => n.value > 1)
const steps = computed(() => (multi.value ? n.value + 1 : 1)) // last one = Review
const draftKey = `questionnaire:${props.requestId}`
const saved = decodeDraft(readDraft(draftKey), props.questions) // survives unmount and reload until answered
const step = ref(saved?.step ?? 0)
const sel = ref<Sel[]>(saved?.sel ?? props.questions.map(() => undefined))
const texts = ref<string[]>(saved?.texts ?? props.questions.map(() => '')) // Other text / free text; kept when switching options
watch(
  [step, sel, texts],
  () => writeDraft(draftKey, encodeDraft({ step: step.value, sel: sel.value, texts: texts.value })),
  { deep: true },
)
const body = useTemplateRef<HTMLElement>('body')

const isChoice = (i: number) => !!props.questions[i]!.options
const pickOf = (i: number): Pick => {
  const s = sel.value[i]
  if (isChoice(i)) {
    if (s === OTHER) return texts.value[i]!.trim() ? { answer: texts.value[i]!.trim(), custom: true } : undefined
    return typeof s === 'string' ? { answer: s, custom: false } : undefined
  }
  return texts.value[i]!.trim() ? { answer: texts.value[i]!.trim(), custom: true } : undefined
}
const picks = computed(() => props.questions.map((_, i) => pickOf(i)))

const go = (i: number) => {
  step.value = Math.max(0, Math.min(steps.value - 1, i))
}
const next = () => (step.value >= steps.value - 1 ? submit() : go(step.value + 1))
const submit = () => {
  if (!props.busy) emit('answer', { value: buildAnswers(props.questions, picks.value) })
}
function choose(i: number, o: string) {
  sel.value[i] = o
  if (multi.value) go(i + 1)
}

function focusFirst() {
  if (props.first) body.value?.querySelector<HTMLElement>('textarea, input, button')?.focus()
}
onMounted(focusFirst)
watch(() => props.first, focusFirst, { flush: 'post' })
watch(step, () => nextTick(focusFirst))
</script>

<template>
  <div class="space-y-3" @keydown.enter.meta.prevent="submit" @keydown.enter.ctrl.prevent="submit">
    <div v-if="multi" class="flex flex-wrap items-center gap-1" role="group" aria-label="Questions">
      <UButton
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Previous question"
        :disabled="step === 0"
        @click="go(step - 1)"
      />
      <UButton
        v-for="i in steps"
        :key="i"
        :label="i === steps ? 'Review' : String(i)"
        size="xs"
        :color="i <= n && picks[i - 1] ? 'primary' : 'neutral'"
        :aria-label="i === steps ? 'Review' : i <= n && picks[i - 1] ? `Question ${i}, answered` : `Question ${i}`"
        :variant="step === i - 1 ? 'solid' : 'soft'"
        :aria-current="step === i - 1 ? 'step' : undefined"
        @click="go(i - 1)"
      />
      <UButton
        icon="i-lucide-arrow-right"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Next question"
        :disabled="step === steps - 1"
        @click="go(step + 1)"
      />
    </div>

    <div ref="body">
      <div v-if="step < n" :key="step" class="space-y-2">
        <h2 class="whitespace-pre-wrap break-words text-sm font-medium text-highlighted">
          {{ questions[step]!.prompt }}
        </h2>
        <template v-if="isChoice(step)">
          <div class="flex flex-wrap gap-2">
            <template v-for="o in questions[step]!.options" :key="o">
              <UButton
                class="max-w-full text-left"
                :aria-pressed="sel[step] === o"
                v-bind="
                  sel[step] === o
                    ? { color: 'primary', variant: 'solid' }
                    : o === questions[step]!.recommended
                      ? { color: 'primary', variant: 'soft' }
                      : { color: 'neutral', variant: 'soft' }
                "
                :disabled="busy"
                @click="choose(step, o)"
              >
                <span class="wrap-anywhere">{{ o }}</span>
                <template v-if="o === questions[step]!.recommended" #trailing
                  ><span class="shrink-0 text-xs opacity-75">Recommended</span></template
                >
              </UButton>
            </template>
            <UButton
              v-if="questions[step]!.allowOther"
              label="Other…"
              class="whitespace-normal text-left"
              :aria-pressed="sel[step] === OTHER"
              v-bind="
                sel[step] === OTHER ? { color: 'primary', variant: 'solid' } : { color: 'neutral', variant: 'soft' }
              "
              :disabled="busy"
              @click="sel[step] = OTHER"
            />
          </div>
          <UTextarea
            v-if="sel[step] === OTHER"
            autoresize
            :rows="1"
            :maxrows="6"
            v-model="texts[step]"
            :placeholder="questions[step]!.placeholder"
            aria-label="Other answer"
            maxlength="4000"
            class="w-full"
            autofocus
            @keydown.enter.exact.prevent="next"
          />
        </template>
        <UTextarea
          v-else
          autoresize
          :rows="1"
          :maxrows="6"
          v-model="texts[step]"
          :placeholder="questions[step]!.placeholder"
          :aria-label="questions[step]!.prompt"
          maxlength="4000"
          class="w-full"
          @keydown.enter.exact.prevent="next"
        />
      </div>

      <div v-else class="space-y-1" role="list" aria-label="Review answers">
        <div v-for="(q, i) in questions" :key="q.id" role="listitem">
          <button
            type="button"
            class="block w-full wrap-anywhere rounded-md bg-(--ui-bg-panel) p-2 text-left text-sm hover:bg-elevated"
            @click="go(i)"
          >
            <span class="text-muted">{{ q.prompt }}</span>
            <span class="mx-1 text-dimmed" aria-hidden="true">→</span>
            <span :class="picks[i] ? 'text-highlighted' : 'text-dimmed'">{{ picks[i]?.answer ?? '(no answer)' }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="flex items-center gap-2">
      <UButton v-if="!multi || step === steps - 1" label="Submit" :loading="busy" :disabled="busy" @click="submit" />
      <UButton
        label="Cancel"
        color="neutral"
        variant="ghost"
        size="sm"
        :disabled="busy"
        @click="emit('answer', { cancelled: true })"
      />
    </div>
  </div>
</template>
