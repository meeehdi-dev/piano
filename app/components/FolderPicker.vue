<script setup lang="ts">
import type { DirListing } from '#shared/types/project'

const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ exclude: string[]; busy: boolean }>()
const emit = defineEmits<{ select: [path: string] }>()

const listing = ref<DirListing | null>(null)
const home = ref('')
const loading = ref(false)
const error = ref('')
const showHidden = ref(false)
const filter = ref('')
const pressed = ref('')
let seq = 0

async function load(path?: string) {
  const mine = ++seq
  loading.value = true
  error.value = ''
  try {
    const res = await $fetch<DirListing>('/api/fs/list', {
      query: { ...(path ? { path } : {}), ...(showHidden.value ? { hidden: '1' } : {}) },
    })
    if (mine !== seq) return
    if (!path) home.value = res.path
    listing.value = res
  } catch (e) {
    if (mine !== seq) return
    error.value = apiError(e, 'Could not list this folder.').message
  } finally {
    if (mine === seq) loading.value = false
  }
}

function go(path?: string) {
  filter.value = ''
  load(path)
}

watch(open, (v) => {
  if (!v) return
  showHidden.value = false
  filter.value = ''
  pressed.value = ''
  listing.value = null
  creating.value = false
  newName.value = ''
  mkError.value = ''
  load()
})
watch(
  () => props.busy,
  (b) => {
    if (!b) pressed.value = ''
  },
)

// The server only lists under home, so the trail always starts at "~".
const crumbs = computed(() => {
  const p = listing.value?.path
  if (!p || !home.value) return []
  const out = [{ label: '~', path: home.value }]
  let acc = home.value
  for (const seg of p.slice(home.value.length).split('/').filter(Boolean)) {
    acc += '/' + seg
    out.push({ label: seg, path: acc })
  }
  return out
})

const shown = computed(() => {
  const q = filter.value.trim().toLowerCase()
  const all = listing.value?.entries ?? []
  return q ? all.filter((e) => e.name.toLowerCase().includes(q)) : all
})
const creating = ref(false)
const newName = ref('')
const mkError = ref('')
const mkBusy = ref(false)
async function mkdir() {
  const parent = listing.value?.path
  const name = newName.value.trim()
  if (!parent || !name || mkBusy.value) return
  mkBusy.value = true
  mkError.value = ''
  try {
    const r = await $fetch<{ path: string }>('/api/fs/mkdir', { method: 'POST', body: { parent, name } })
    creating.value = false
    newName.value = ''
    go(r.path)
  } catch (e) {
    mkError.value = apiError(e, 'Could not create the folder.').message
  } finally {
    mkBusy.value = false
  }
}
const added = (p: string) => props.exclude.includes(p)
function add(path: string) {
  pressed.value = path
  emit('select', path)
}
</script>

<template>
  <UModal v-model:open="open" title="Choose a folder" description="Pick a folder on this Mac, or create a new one.">
    <template #body>
      <div class="flex flex-col gap-3">
        <div class="flex items-center gap-2">
          <UButton
            icon="i-lucide-arrow-up"
            color="neutral"
            variant="soft"
            aria-label="Up"
            :disabled="!listing?.parent"
            @click="listing?.parent && go(listing.parent)"
          />
          <nav aria-label="Path" class="flex min-w-0 flex-1 items-center overflow-x-auto">
            <template v-for="(c, i) in crumbs" :key="c.path">
              <UIcon v-if="i" name="i-lucide-chevron-right" class="size-3.5 shrink-0 text-muted" aria-hidden="true" />
              <span
                v-if="i === crumbs.length - 1"
                aria-current="page"
                class="shrink-0 px-1 text-xs font-medium text-highlighted"
                >{{ c.label }}</span
              >
              <UButton
                v-else
                :label="c.label"
                variant="link"
                size="xs"
                color="neutral"
                class="shrink-0"
                @click="go(c.path)"
              />
            </template>
          </nav>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <UInput
            v-model="filter"
            placeholder="Filter folders"
            aria-label="Filter folders"
            icon="i-lucide-search"
            class="min-w-0 flex-1"
          />
          <UCheckbox v-model="showHidden" label="Show hidden folders" @update:model-value="load(listing?.path)" />
          <UButton
            icon="i-lucide-folder-plus"
            label="New folder"
            color="neutral"
            variant="soft"
            size="sm"
            :disabled="!listing"
            @click="
              creating = !creating;
              mkError = ''
            "
          />
        </div>
        <form v-if="creating" class="flex gap-2" @submit.prevent="mkdir">
          <UInput
            v-model="newName"
            placeholder="Folder name"
            aria-label="New folder name"
            autofocus
            class="min-w-0 flex-1"
          />
          <UButton type="submit" label="Create" :loading="mkBusy" :disabled="!newName.trim()" />
        </form>
        <p v-if="mkError" role="alert" class="text-sm text-error">{{ mkError }}</p>

        <p v-if="error" role="alert" class="text-sm text-error">{{ error }}</p>

        <div class="max-h-[60vh] overflow-y-auto rounded-lg bg-(--ui-bg-panel) p-1" :aria-busy="loading">
          <p v-if="loading && !listing" class="p-3 text-sm text-muted">Loading…</p>
          <p v-else-if="!shown.length" class="p-3 text-sm text-muted">{{ loading ? 'Loading…' : 'No folders here' }}</p>
          <ul v-else :class="{ 'opacity-60': loading }">
            <li v-for="e in shown" :key="e.path" class="flex items-center gap-2 rounded-md hover:bg-elevated">
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-2 text-left text-sm"
                :class="e.isRepo ? 'text-primary' : ''"
                @click="go(e.path)"
              >
                <UIcon :name="e.isRepo ? 'i-lucide-git-branch' : 'i-lucide-folder'" class="size-4 shrink-0" />
                <span class="truncate">{{ e.name }}</span>
              </button>
              <UButton
                v-if="added(e.path)"
                label="Added"
                size="xs"
                color="neutral"
                variant="soft"
                disabled
                class="mr-2"
              />
              <UButton
                v-else
                label="Add"
                size="xs"
                class="mr-2"
                :loading="busy && pressed === e.path"
                :disabled="busy && pressed !== e.path"
                @click.stop="add(e.path)"
              />
            </li>
          </ul>
        </div>

        <p v-if="listing?.truncated" class="text-xs text-muted">Showing first 1000 folders</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="soft" @click="open = false" />
        <UButton
          v-if="listing && !added(listing.path)"
          label="Use this folder"
          :loading="busy && pressed === listing.path"
          :disabled="busy && pressed !== listing.path"
          @click="add(listing.path)"
        />
      </div>
    </template>
  </UModal>
</template>
