// Dialog keyboard helpers: focus the first field on open, and ⌘/Ctrl+Enter confirms the top dialog.

/** Reka `onOpenAutoFocus`: focus the first text field (else a select trigger) in the dialog body. */
export function focusFirstField(e: Event) {
  const body = (e.currentTarget as HTMLElement | null)?.querySelector('[data-slot=body]')
  const usable = (el: HTMLElement) => !(el as HTMLInputElement).disabled && el.getClientRects().length > 0
  const pick = (sel: string) => [...(body?.querySelectorAll<HTMLElement>(sel) ?? [])].find(usable)
  const el = pick('input:not([type=hidden],[type=checkbox],[type=radio]), textarea') ?? pick('[aria-haspopup=listbox]')
  if (!el) return
  e.preventDefault()
  el.focus()
}

/** The button ⌘+Enter should click: a submit button, else the last of two or more. */
export function pickConfirm<T extends { type?: string }>(buttons: T[]): T | undefined {
  return buttons.find((b) => b.type === 'submit') ?? (buttons.length >= 2 ? buttons.at(-1) : undefined)
}

// UModal content only: Slideover carries data-side and vaul (UDrawer, the mobile sidebar) data-vaul-drawer.
const MODAL = '[role=dialog][data-slot=content][data-state=open]:not([data-side],[data-vaul-drawer])'

export function confirmModal(e: KeyboardEvent) {
  if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter' || e.isComposing) return
  // Focus is inside the dialog the user is in (a z-60 Trust dialog is not last in the DOM); else the last one.
  const top =
    document.activeElement?.closest<HTMLElement>(MODAL) ?? [...document.querySelectorAll<HTMLElement>(MODAL)].at(-1)
  if (!top) return
  const form = document.activeElement?.closest('form')
  if (form && top.contains(form)) {
    // Click the form's own submit button, not requestSubmit(): a disabled/loading Save stays a no-op.
    const submit = [...form.elements].find((el) => el instanceof HTMLButtonElement && el.type === 'submit')
    if (submit) {
      e.preventDefault()
      ;(submit as HTMLButtonElement).click()
      return
    }
  }
  const footer = top.querySelector(':scope > [data-slot=footer]') ?? top.querySelector('#settings-save')
  const btn = pickConfirm([...(footer?.querySelectorAll('button') ?? [])])
  if (!btn) return
  e.preventDefault()
  btn.click()
}
