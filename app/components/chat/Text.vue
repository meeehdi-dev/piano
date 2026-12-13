<script setup lang="ts">
import { fade } from 'comark/effects'
import type { MarkdownDocument } from 'comark'
import AttachmentBadge from './AttachmentBadge.vue'
import ChatRef from './ChatRef.vue'
import FileLink from './FileLink.vue'
import { createLiveParser, parseLiveMarkdown, parseMarkdown, peekMarkdown } from '~/composables/useMarkdown'

const props = withDefaults(defineProps<{ text: string; streaming?: boolean }>(), { streaming: false })

const effects = [fade({ delay: 0, duration: 350, easing: 'ease-out' })]
const live = createLiveParser()
const tree = shallowRef<MarkdownDocument | undefined>(props.streaming ? undefined : peekMarkdown(props.text))
let busy = false
let dirty = false
let dead = false
let seq = 0

// One parse in flight, latest wins: every delta shows as soon as the previous parse is done.
async function parse() {
  if (busy) return void (dirty = true)
  busy = true
  try {
    do {
      dirty = false
      const id = ++seq
      const text = props.text
      let next: MarkdownDocument
      try {
        next = props.streaming ? await parseLiveMarkdown(live, text) : await parseMarkdown(text)
      } catch {
        continue
      } // keep the last tree (raw text if none)
      if (!dead && id === seq) tree.value = next
    } while (dirty && !dead)
  } finally {
    busy = false
  }
}

watch(() => [props.text, props.streaming] as const, parse)
if (!tree.value && props.text) parse()
onBeforeUnmount(() => {
  dead = true
})
</script>

<template>
  <MarkdownDocument
    v-if="tree"
    :value="tree"
    :streaming="streaming"
    :effects="effects"
    :components="streaming ? { ChatRef, AttachmentBadge } : { FileLink, ChatRef, AttachmentBadge }"
    class="min-w-0 space-y-2 wrap-anywhere"
  />
  <p v-else class="min-w-0 whitespace-pre-wrap wrap-anywhere">{{ text }}</p>
</template>
