// One shared clock for the whole app; client-only app (ssr: false).
const now = ref(Date.now())
setInterval(() => (now.value = Date.now()), 30_000)

/** Current time in ms, updated every 30 s. */
export const useNow = () => readonly(now)
