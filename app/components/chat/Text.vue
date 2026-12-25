<script setup lang="ts">
import { fade } from 'comark/effects'
import type { MarkdownDocument } from 'comark'
import AttachmentBadge from './AttachmentBadge.vue'
import ChatRef from './ChatRef.vue'
import FileLink from './FileLink.vue'
import InlineCode from './InlineCode.vue'
import MermaidDiagram from './MermaidDiagram.vue'
import { mentionItems } from '~/utils/mentions'
import {
  createLiveParser,
  parseLiveMarkdown,
  parseMarkdown,
  peekMarkdown,
  setKnownMentions,
} from '~/composables/useMarkdown'

const props = withDefaults(defineProps<{ text: string; streaming?: boolean }>(), { streaming: false })

// Known @mentions are highlighted; a changed list re-parses (setKnownMentions drops the cache).
const { agents } = useAgents()
const { projects } = useProjects()
const names = computed(() => mentionItems(agents.value, projects.value).map((i) => i.name.toLowerCase()))
setKnownMentions(names.value)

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
watch(names, (n) => {
  if (setKnownMentions(n)) parse()
})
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
    :components="
      streaming
        ? { ProseCode: InlineCode, ChatRef, AttachmentBadge }
        : { ProseCode: InlineCode, FileLink, ChatRef, AttachmentBadge, Mermaid: MermaidDiagram }
    "
    class="min-w-0 space-y-2 wrap-anywhere [&>mermaid]:block"
  />
  <p v-else class="min-w-0 whitespace-pre-wrap wrap-anywhere">{{ text }}</p>
</template>
