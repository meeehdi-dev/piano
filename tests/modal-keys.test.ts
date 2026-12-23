import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusFirstField, pickConfirm } from '../app/utils/modal-keys'

describe('pickConfirm', () => {
  const cancel = { type: 'button' }
  const ok = { type: 'button' }
  const submit = { type: 'submit' }
  it('prefers a submit button', () => expect(pickConfirm([submit, cancel])).toBe(submit))
  it('else takes the last of several', () => expect(pickConfirm([cancel, ok])).toBe(ok))
  it('ignores a lone button', () => expect(pickConfirm([cancel])).toBeUndefined())
  it('handles none', () => expect(pickConfirm([])).toBeUndefined())
})

describe('focusFirstField', () => {
  afterEach(() => vi.unstubAllGlobals())
  const field = ({ disabled = false, visible = true } = {}) => ({
    disabled,
    getClientRects: () => (visible ? [{}] : []),
    focus: vi.fn(),
    click: vi.fn(),
  })
  function open({ text = [] as ReturnType<typeof field>[], select = [] as ReturnType<typeof field>[], touch = false }) {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: touch && q === '(pointer: coarse)' }))
    const body = { querySelectorAll: (sel: string) => (sel.startsWith('input') ? text : select) }
    const content = { querySelector: () => body, focus: vi.fn() }
    const e = { currentTarget: content, preventDefault: vi.fn() }
    focusFirstField(e as unknown as Event)
    return { content, prevented: e.preventDefault }
  }

  it('focuses a text field over a select, without a click', () => {
    const [text, select] = [field(), field()]
    const { prevented } = open({ text: [text], select: [select] })
    expect(text.focus).toHaveBeenCalledOnce()
    expect(text.click).not.toHaveBeenCalled()
    expect(select.focus).not.toHaveBeenCalled()
    expect(select.click).not.toHaveBeenCalled()
    expect(prevented).toHaveBeenCalled()
  })
  it('focuses then opens a lone select', () => {
    const select = field()
    const { prevented } = open({ select: [select] })
    expect(select.focus).toHaveBeenCalledBefore(select.click)
    expect(select.click).toHaveBeenCalledOnce()
    expect(prevented).toHaveBeenCalled()
  })
  it('skips disabled and hidden controls', () => {
    const skipped = [field({ disabled: true }), field({ visible: false })]
    const select = field()
    open({ text: skipped, select: [...skipped, select] })
    for (const s of skipped) {
      expect(s.focus).not.toHaveBeenCalled()
      expect(s.click).not.toHaveBeenCalled()
    }
    expect(select.click).toHaveBeenCalledOnce()
  })
  it('leaves the default without a field', () => expect(open({}).prevented).not.toHaveBeenCalled())
  it('focuses only the dialog on touch', () => {
    const [text, select] = [field(), field()]
    const { content, prevented } = open({ text: [text], select: [select], touch: true })
    expect(content.focus).toHaveBeenCalledOnce()
    expect(prevented).toHaveBeenCalled()
    for (const el of [text, select]) {
      expect(el.focus).not.toHaveBeenCalled()
      expect(el.click).not.toHaveBeenCalled()
    }
  })
})
