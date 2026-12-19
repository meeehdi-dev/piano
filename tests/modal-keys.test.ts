import { describe, expect, it } from 'vitest'
import { pickConfirm } from '../app/utils/modal-keys'

describe('pickConfirm', () => {
  const cancel = { type: 'button' }
  const ok = { type: 'button' }
  const submit = { type: 'submit' }
  it('prefers a submit button', () => expect(pickConfirm([submit, cancel])).toBe(submit))
  it('else takes the last of several', () => expect(pickConfirm([cancel, ok])).toBe(ok))
  it('ignores a lone button', () => expect(pickConfirm([cancel])).toBeUndefined())
  it('handles none', () => expect(pickConfirm([])).toBeUndefined())
})
