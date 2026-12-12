let ctx: AudioContext | undefined

/** Done chime (WebAudio). Unlocked by the first pointerdown/keydown; muted flag persists in localStorage. */
export const useChime = () => {
  const muted = useState('chime-muted', () => false)
  onMounted(() => {
    muted.value = localStorage.getItem('piano:mute') === '1'
    const unlock = () => {
      ctx ??= new AudioContext()
      void ctx.resume()
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    onBeforeUnmount(() => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    })
  })
  watch(muted, (v) => {
    if (import.meta.client) localStorage.setItem('piano:mute', v ? '1' : '0')
  })
  const play = () => {
    if (!import.meta.client || muted.value || !ctx || ctx.state !== 'running') return
    const t = ctx.currentTime
    ;[659.25, 880].forEach((f, i) => {
      const o = ctx!.createOscillator(),
        g = ctx!.createGain()
      const s = t + i * 0.12
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, s)
      g.gain.exponentialRampToValueAtTime(0.08, s + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.13)
      o.connect(g).connect(ctx!.destination)
      o.start(s)
      o.stop(s + 0.14)
    })
  }
  return { muted, play }
}
