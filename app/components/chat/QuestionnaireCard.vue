<script setup lang="ts">
import type { ChatDialog } from '#shared/types/chat'
import {
  buildAnswers,
  decodeDraft,
  dismissBody,
  draftPicks,
  encodeDraft,
  MAX_SINGLE_PAGE,
  OTHER,
  type Draft,
  type Sel,
} from '#shared/utils/questionnaire'

const props = defineProps<{
  requestId: string
  questionnaire: NonNullable<ChatDialog['questionnaire']>
  busy?: boolean
  first?: boolean
}>()
const emit = defineEmits<{ answer: [body: { value?: string; cancelled?: true }] }>()

const questions = computed(() => props.questionnaire.questions)
const n = computed(() => questions.value.length)
const stepper = computed(() => n.value > MAX_SINGLE_PAGE)
const steps = computed(() => (stepper.value ? n.value + 1 : 1)) // last one = Review
const draftKey = `questionnaire:${props.requestId}`
const saved = decodeDraft(readDraft(draftKey), questions.value) // survives unmount and reload until answered
const step = ref(saved?.step ?? 0)
const sel = ref<Sel[]>(saved?.sel ?? questions.value.map(() => undefined)) // chosen option label, OTHER, or nothing
const texts = ref<string[]>(saved?.texts ?? questions.value.map(() => '')) // Other text / free text; kept when switching options
const note = ref(saved?.note ?? '')
const draft = (): Draft => ({ step: step.value, sel: sel.value, texts: texts.value, note: note.value })
watch([step, sel, texts, note], () => writeDraft(draftKey, encodeDraft(draft())), { deep: true })
const body = useTemplateRef<HTMLElement>('body')
const collapsed = ref(false)

const picks = computed(() => draftPicks(questions.value, draft()))
const onReview = computed(() => !stepper.value || step.value >= n.value)
const shown = computed(() =>
  stepper.value ? (step.value < n.value ? [step.value] : []) : questions.value.map((_, i) => i),
)
const showNote = computed(() => onReview.value)

const go = (i: number) => {
  step.value = Math.max(0, Math.min(steps.value - 1, i))
}
const submit = () => {
  if (!props.busy) emit('answer', { value: buildAnswers(questions.value, picks.value, { note: note.value }) })
}
// Replying in chat instead: partial answers (if any) go back, the model is told to wait for the owner.
const dismiss = () => {
  if (!props.busy) emit('answer', dismissBody(questions.value, draft()))
}
// Enter in a text field: next field on the page, next step, or submit.
function enter(e: KeyboardEvent) {
  const fields = Array.from(body.value?.querySelectorAll<HTMLElement>('textarea') ?? [])
  const nextField = fields[fields.indexOf(e.target as HTMLElement) + 1]
  if (!stepper.value && nextField) return nextField.focus()
  if (stepper.value && step.value < n.value) return go(step.value + 1)
  submit()
}
function choose(i: number, label: string | typeof OTHER) {
  sel.value[i] = label
  if (stepper.value && label !== OTHER) go(i + 1)
}
// Radio keys: arrows move the selection within a question.
function arrow(i: number, e: KeyboardEvent) {
  const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
  if (!d) return
  e.preventDefault()
  const rows = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role=radio]'))
  const to = rows[(rows.indexOf(document.activeElement as HTMLElement) + d + rows.length) % rows.length]
  to?.focus()
  to?.click()
}
const tab = (i: number, key: string | typeof OTHER, first: boolean) =>
  sel.value[i] === key || (sel.value[i] === undefined && first) ? 0 : -1

function focusFirst() {
  if (props.first) body.value?.querySelector<HTMLElement>('textarea, input, button')?.focus()
}
onMounted(focusFirst)
watch(() => props.first, focusFirst, { flush: 'post' })
watch(step, () => nextTick(focusFirst))
</script>

<template>
  <div
    class="flex flex-col"
    @keydown.enter.meta.prevent="submit"
    @keydown.enter.ctrl.prevent="submit"
    @keydown.esc.prevent.stop="dismiss"
  >
    <!-- Takes over the card's p-2 (-my-2 + py-2): 8px gap when pinned and 8px bottom when collapsed. The content's pt-2 starts below the header's bottom padding. -->
    <div class="sticky top-0 z-10 -my-2 flex items-center justify-between gap-2 bg-(--ui-bg-base) py-2">
      <span class="text-xs text-dimmed">Questionnaire · {{ n }} {{ n === 1 ? 'question' : 'questions' }}</span>
      <UButton
        :icon="collapsed ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        color="neutral"
        variant="ghost"
        size="xs"
        :aria-label="collapsed ? 'Expand questionnaire' : 'Collapse questionnaire'"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      />
    </div>
    <!-- UCollapsible animates the height; kept mounted so typed answers and focus survive a collapse. -->
    <UCollapsible :open="!collapsed" :unmount-on-hide="false">
      <template #content>
        <div class="flex flex-col gap-2 pt-2">
          <!-- A leading heading drops its prose top margin (h2 is mt-12). -->
          <div v-if="questionnaire.message" class="text-sm *:*:first:mt-0" role="region" aria-label="Message">
            <ChatText :text="questionnaire.message" :streaming="false" />
          </div>

          <div v-if="stepper" class="flex flex-wrap items-center gap-1" role="group" aria-label="Questions">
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
              :aria-label="
                i === steps ? 'Review' : i <= n && picks[i - 1] ? `Question ${i}, answered` : `Question ${i}`
              "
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

          <div ref="body" class="space-y-2">
            <div v-for="i in shown" :key="i" class="space-y-2">
              <h2
                :id="`${requestId}-q${i}`"
                class="whitespace-pre-wrap break-words text-sm font-medium text-highlighted"
              >
                {{ questions[i]!.prompt }}
              </h2>
              <template v-if="questions[i]!.options">
                <div
                  class="space-y-2"
                  role="radiogroup"
                  :aria-labelledby="`${requestId}-q${i}`"
                  @keydown="arrow(i, $event)"
                >
                  <button
                    v-for="(o, j) in questions[i]!.options"
                    :key="o.label"
                    type="button"
                    role="radio"
                    :aria-checked="sel[i] === o.label"
                    :tabindex="tab(i, o.label, j === 0)"
                    :disabled="busy"
                    class="flex w-full flex-col gap-0.5 rounded-md p-2 text-left text-sm"
                    :class="sel[i] === o.label ? 'bg-primary/10 text-primary' : 'bg-(--ui-bg-panel) hover:bg-elevated'"
                    @click="choose(i, o.label)"
                  >
                    <span class="flex items-baseline gap-2">
                      <span class="wrap-anywhere font-semibold">{{ o.label }}</span>
                      <UBadge v-if="o.recommended" label="Recommended" color="primary" variant="soft" size="sm" />
                    </span>
                    <span v-if="o.description" class="whitespace-pre-wrap break-words text-xs text-muted">{{
                      o.description
                    }}</span>
                  </button>
                  <button
                    v-if="questions[i]!.allowOther"
                    type="button"
                    role="radio"
                    :aria-checked="sel[i] === OTHER"
                    :tabindex="tab(i, OTHER, false)"
                    :disabled="busy"
                    class="flex w-full flex-col gap-0.5 rounded-md p-2 text-left text-sm"
                    :class="sel[i] === OTHER ? 'bg-primary/10 text-primary' : 'bg-(--ui-bg-panel) hover:bg-elevated'"
                    @click="choose(i, OTHER)"
                  >
                    <span class="font-semibold">Other…</span>
                  </button>
                </div>
                <UTextarea
                  v-if="sel[i] === OTHER"
                  autoresize
                  :rows="1"
                  :maxrows="6"
                  v-model="texts[i]"
                  :placeholder="questions[i]!.placeholder"
                  aria-label="Other answer"
                  maxlength="4000"
                  class="w-full"
                  autofocus
                  @keydown.enter.exact.prevent="enter"
                />
              </template>
              <UTextarea
                v-else
                autoresize
                :rows="1"
                :maxrows="6"
                v-model="texts[i]"
                :placeholder="questions[i]!.placeholder"
                :aria-labelledby="`${requestId}-q${i}`"
                maxlength="4000"
                class="w-full"
                @keydown.enter.exact.prevent="enter"
              />
            </div>

            <div v-if="stepper && step >= n" class="space-y-2" role="list" aria-label="Review answers">
              <div v-for="(q, i) in questions" :key="q.id" role="listitem">
                <button
                  type="button"
                  class="block w-full wrap-anywhere rounded-md bg-(--ui-bg-panel) p-2 text-left text-sm hover:bg-elevated"
                  @click="go(i)"
                >
                  <span class="text-muted">{{ q.prompt }}</span>
                  <span class="mx-1 text-dimmed" aria-hidden="true">→</span>
                  <span :class="picks[i] ? 'text-highlighted' : 'text-dimmed'">{{
                    picks[i]?.answer ?? '(no answer)'
                  }}</span>
                </button>
              </div>
            </div>

            <UTextarea
              v-if="showNote"
              autoresize
              :rows="1"
              :maxrows="6"
              v-model="note"
              placeholder="Anything else? (optional)"
              aria-label="Anything else? (optional)"
              maxlength="4000"
              class="w-full"
              @keydown.enter.exact.prevent="enter"
            />
          </div>

          <div class="flex items-center gap-2">
            <UButton v-if="onReview" label="Submit" :loading="busy" :disabled="busy" @click="submit" />
            <UButton label="Reply in chat instead" color="neutral" variant="soft" :disabled="busy" @click="dismiss" />
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>
