import { LOGIN_MESSAGES } from '../services/ClaudeLogin'

const STATUS: Record<string, number> = {
  busy: 409, no_pending: 409, unsupported: 422, spawn_failed: 500, timeout: 504,
  code_rejected: 422, no_plan: 422, exited: 502, claude_unavailable: 503,
  unauthorized: 422, model_not_found: 502, failed: 502, unavailable: 503,
}
const EXTRA = {
  claude_unavailable: 'Claude Code is not installed on the server',
  unauthorized: 'Claude rejected the token. Check that the account has a Pro or Max plan',
  model_not_found: 'Claude did not know the test model',
  failed: 'The Claude test request failed. Try again',
  unavailable: 'Claude Code is not installed on the server',
} as const
const MESSAGES: Record<string, string> = { ...LOGIN_MESSAGES, ...EXTRA }

/** h3 error with a stable machine code in `data.code` and a plain message. */
export const loginHttpError = (code: string) =>
  createError({ statusCode: STATUS[code] ?? 500, message: MESSAGES[code] ?? 'Error', data: { code } })
