<script setup lang="ts">
import type { ChatDialog } from '#shared/types/chat'

const props = withDefaults(defineProps<{ dialog: ChatDialog; busy?: boolean; first?: boolean }>(), { first: false })
const emit = defineEmits<{ answer: [body: { value?: string; confirmed?: boolean; cancelled?: true }] }>()

const text = ref(props.dialog.prefill ?? '')
const root = useTemplateRef<HTMLElement>('root')

// Only the oldest card focuses, never on touch; first control is the input/textarea, else the first button.
function focusFirst() {
  if (props.first && !props.dialog.questionnaire && !isTouch())
    root.value?.querySelector<HTMLElement>('textarea, input, button')?.focus()
}
onMounted(focusFirst)
watch(() => props.first, focusFirst, { flush: 'post' })
</script>

<template>
  <section
    ref="root"
    class="flex flex-col gap-2 rounded-lg bg-(--ui-bg-base) p-2 [--ui-bg-field:var(--ui-bg-panel)]"
    role="group"
    :aria-label="dialog.title"
    @keydown.esc.prevent.stop="!dialog.questionnaire && emit('answer', { cancelled: true })"
  >
    <div v-if="!dialog.sendChat && !dialog.questionnaire" class="flex flex-col gap-1">
      <h2 class="text-sm font-medium text-highlighted">{{ dialog.title }}</h2>
      <p v-if="dialog.message" class="whitespace-pre-wrap break-words text-sm text-muted">{{ dialog.message }}</p>
    </div>
    <ChatQuestionnaireCard
      v-if="dialog.questionnaire"
      :request-id="dialog.requestId"
      :questionnaire="dialog.questionnaire"
      :busy="busy"
      :first="first"
      @answer="emit('answer', $event)"
    />
    <template v-else-if="dialog.sendChat">
      <div class="flex flex-col gap-2">
        <div class="flex flex-col gap-0.5">
          <h2 class="text-sm font-medium text-highlighted">
            Send to "{{ dialog.sendChat.title }}" in {{ dialog.sendChat.place }}
          </h2>
          <p class="text-xs text-dimmed">10 agent messages without you</p>
        </div>
        <p
          class="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-(--ui-bg-panel) p-2 text-sm text-muted"
          tabindex="0"
          aria-label="Message"
        >
          {{ dialog.sendChat.text }}
        </p>
      </div>
      <div class="flex gap-2">
        <UButton label="Accept" :loading="busy" :disabled="busy" @click="emit('answer', { confirmed: true })" />
        <UButton
          label="Decline"
          color="neutral"
          variant="soft"
          :disabled="busy"
          @click="emit('answer', { confirmed: false })"
        />
      </div>
    </template>
    <div v-else-if="dialog.method === 'select'" class="flex flex-wrap gap-2">
      <UButton
        v-for="o in dialog.options ?? []"
        :key="o"
        :label="o"
        color="neutral"
        variant="soft"
        :disabled="busy"
        @click="emit('answer', { value: o })"
      />
    </div>
    <div v-else-if="dialog.method === 'confirm'" class="flex gap-2">
      <UButton label="Yes" :disabled="busy" @click="emit('answer', { confirmed: true })" />
      <UButton
        label="No"
        color="neutral"
        variant="soft"
        :disabled="busy"
        @click="emit('answer', { confirmed: false })"
      />
    </div>
    <form v-else class="flex items-end gap-2" @submit.prevent="emit('answer', { value: text })">
      <UTextarea
        v-if="dialog.method === 'editor'"
        v-model="text"
        :rows="6"
        :placeholder="dialog.placeholder"
        :aria-label="dialog.title"
        class="w-full"
        @keydown.enter.meta.prevent="emit('answer', { value: text })"
        @keydown.enter.ctrl.prevent="emit('answer', { value: text })"
      />
      <UInput v-else v-model="text" :placeholder="dialog.placeholder" :aria-label="dialog.title" class="w-full" />
      <UButton type="submit" icon="i-lucide-arrow-up" aria-label="Submit" :loading="busy" />
    </form>
    <UButton
      v-if="!dialog.sendChat && !dialog.questionnaire"
      label="Cancel"
      class="self-start"
      color="neutral"
      variant="ghost"
      size="sm"
      :disabled="busy"
      @click="emit('answer', { cancelled: true })"
    />
  </section>
</template>
