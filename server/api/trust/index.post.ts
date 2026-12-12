import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { isUsableCwd, Trust, TRUST_CHOICES, type TrustChoice } from '../../services/Trust'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ cwd?: unknown; choice?: unknown }>(event)
  return await run(
    Effect.gen(function* () {
      const { cwd, choice } = body ?? {}
      if (!isUsableCwd(cwd)) return yield* new BadRequest({ message: 'cwd must be an existing absolute path' })
      if (typeof choice !== 'string' || !TRUST_CHOICES.includes(choice as TrustChoice))
        return yield* new BadRequest({ message: 'invalid choice' })
      const trust = yield* Trust
      yield* trust
        .choose(cwd, choice as TrustChoice)
        .pipe(Effect.mapError((e) => new BadRequest({ message: e.message })))
      return { ok: true }
    }),
    event,
  )
})
