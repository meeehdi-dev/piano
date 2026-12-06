<script setup lang="ts">
import type { MDCRoot } from '@nuxtjs/mdc'
import { parseLiveMarkdown, parseMarkdown, peekMarkdown } from '~/composables/useMarkdown'

const props = withDefaults(defineProps<{ text: string; streaming?: boolean }>(), { streaming: false })

const tree = shallowRef<MDCRoot | undefined>(props.streaming ? undefined : peekMarkdown(props.text))
let shown = 0 // text length at the previous live render
let fade = 0
let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined
let lastRun = 0

async function parse() {
  timer = undefined
  const id = ++seq
  const text = props.text
  let next: MDCRoot
  try {
    if (props.streaming) {
      fade ^= 1
      const at = shown
      shown = text.length
      lastRun = Date.now()
      next = await parseLiveMarkdown(text, at, fade)
    } else next = await parseMarkdown(text)
  } catch { return } // keep the last tree (raw text if none)
  if (id === seq) tree.value = next
}

// Leading + trailing throttle (120 ms): the last chunk is always parsed.
function schedule() {
  if (!props.streaming) return void parse()
  if (timer) return
  timer = setTimeout(parse, Math.max(0, 120 - (Date.now() - lastRun)))
}

watch(() => [props.text, props.streaming] as const, schedule)
if (!tree.value && props.text) schedule()
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <MDCRenderer v-if="tree" :body="tree" :data="{}" class="min-w-0 space-y-2 break-words" :class="{ streaming }" />
  <p v-else class="min-w-0 whitespace-pre-wrap break-words" :class="{ streaming }">{{ text }}</p>
</template>
