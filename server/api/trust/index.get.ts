import { Effect } from 'effect'
import { BadRequest } from '../../services/Errors'
import { isUsableCwd, Trust } from '../../services/Trust'

export default defineEventHandler(async (event) => {
  const cwd = getQuery(event).cwd
  setHeader(event, 'Cache-Control', 'no-store')
  return await run(Effect.gen(function*() {
    if (!isUsableCwd(cwd)) return yield* new BadRequest({ message: 'cwd must be an existing absolute path' })
    const { required, cwd: c, parent, prompt, options } = yield* (yield* Trust).check(cwd)
    return { required, cwd: c, parent, prompt, options }
  }).pipe(Effect.provide(Trust.layer)), event)
})
