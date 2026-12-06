/** Plain message from an h3 error body (`{ message, data: { code } }`). */
export const apiError = (e: unknown, fallback = 'That did not work. Try again.') => {
  if ((e as { cancelled?: boolean })?.cancelled) return { message: '', code: 'cancelled' }
  const d = (e as { data?: { message?: string; data?: { code?: string } } })?.data
  return { message: d?.message || fallback, code: d?.data?.code }
}
