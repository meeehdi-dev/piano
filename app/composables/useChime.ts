let ctx: AudioContext | undefined
let room: AudioBuffer | undefined

/** Room reverb: decaying stereo noise that gets darker with time. */
const makeRoom = (c: BaseAudioContext) => {
  const seconds = 1.9
  const buffer = c.createBuffer(2, c.sampleRate * seconds, c.sampleRate)
  for (const ch of [0, 1]) {
    const d = buffer.getChannelData(ch)
    let y = 0
    for (let i = 0; i < d.length; i++) {
      const t = i / c.sampleRate
      y += (0.12 + 0.5 * Math.exp(-t * 4)) * (Math.random() * 2 - 1 - y)
      d[i] = y * Math.min(1, t / 0.02) * Math.exp(-t * 3.6) * Math.min(1, (seconds - t) / 0.2)
    }
  }
  return buffer
}

/** One soft G5 that bends up into pitch, then fades into the room. */
const chime = (c: BaseAudioContext) => {
  const t = c.currentTime
  const out = c.createGain(),
    reverb = c.createConvolver(),
    wet = c.createGain()
  out.gain.value = 0.062
  wet.gain.value = 0.32
  reverb.buffer = room ??= makeRoom(c)
  out.connect(c.destination)
  out.connect(reverb).connect(wet).connect(c.destination)
  for (const { f, level, fade } of [
    { f: 783.99, level: 1, fade: 0.175 },
    { f: 1567.98, level: 0.08, fade: 0.1 },
  ]) {
    const o = c.createOscillator(),
      g = c.createGain()
    o.frequency.setValueAtTime(f * 0.94, t)
    o.frequency.setTargetAtTime(f, t, 0.025)
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(level, t + 0.015)
    g.gain.setTargetAtTime(0, t + 0.015, fade)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + 2)
  }
}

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
    chime(ctx)
  }
  return { muted, play }
}
