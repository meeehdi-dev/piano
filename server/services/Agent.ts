import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import {
  createModels,
  getSupportedThinkingLevels,
  type AuthContext,
  type CredentialStore,
  type Model,
  type ModelThinkingLevel,
  type Models,
  type MutableModels,
  type Provider,
} from '@earendil-works/pi-ai'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'
import { createRegistry, Harness, type ConversationId, type EntryRecord, type JsonObject } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { Cause, Context, Effect, Exit, Layer, Queue, Redacted, Schema, Scope, Semaphore, Stream } from 'effect'
import { join } from 'node:path'
import { AppConfig } from './Config'
import { Db } from './Db'
import { ClaudeProvider } from './ClaudeProvider'
import { acquireLease, DEFAULT_LEASE, type LeaseOptions, LeaseTimeout } from './Lease'
import { ModelAccess, type AccessKind } from './ModelAccess'
import { NotFound } from './Errors'
import { cleanTitle, toMessages } from '../utils/entries'

/** Message is safe for logs/clients: never contains secrets. */
export class AgentError extends Schema.TaggedError<AgentError>()('AgentError', { message: Schema.String }) {}

export interface ModelRef {
  readonly provider: string
  readonly modelId: string
}

export interface ModelSummary extends ModelRef {
  readonly name: string
  readonly reasoning: boolean
  readonly thinkingLevels: ReadonlyArray<ModelThinkingLevel>
}

export interface ChatView {
  /** Window over the transcript, oldest first. */
  readonly entries: ReadonlyArray<EntryRecord>
  /** Entry just before the window, if any. */
  readonly before?: number
  /** `docs["pi.live"]`: running generation (streamed partial), tool calls, runFailure. */
  readonly live?: JsonObject
}

export type ValidationFailure = 'unavailable' | 'unauthorized' | 'model_not_found' | 'failed'

export class ValidationError extends Schema.TaggedError<ValidationError>()('ValidationError', {
  reason: Schema.Literals(['unavailable', 'unauthorized', 'model_not_found', 'failed']),
  message: Schema.String,
}) {}

export interface AgentShape {
  readonly createChat: (opts: { model: ModelRef; thinkingLevel?: ModelThinkingLevel }) => Effect.Effect<string, AgentError | LeaseTimeout>
  /** Durably admits the input and returns at once; the run continues in the background. Same requestId = same submission. */
  readonly submit: (conversationId: string, text: string, requestId: string) => Effect.Effect<void, AgentError | NotFound | LeaseTimeout>
  readonly abort: (conversationId: string) => Effect.Effect<void, AgentError | NotFound | LeaseTimeout>
  /** Resolves when the conversation has no running work. */
  readonly waitIdle: (conversationId: string) => Effect.Effect<void, AgentError | NotFound | LeaseTimeout>
  /** Newest-first paging: returns up to `limit` entries older than `before`, oldest first. */
  readonly entries: (
    conversationId: string,
    opts: { before?: number; limit: number },
  ) => Effect.Effect<{ entries: ReadonlyArray<EntryRecord>; hasMore: boolean }, AgentError | NotFound | LeaseTimeout>
  /** First value = current window (`from` = entry id to start at, for reconnects), then one value per commit. */
  readonly watch: (conversationId: string, opts?: { from?: number }) => Stream.Stream<ChatView, AgentError | NotFound | LeaseTimeout>
  /** One tiny completion with the given (unsaved) credentials. Never echoes the secret. Claude without `secret` = login mode (DATA_DIR/claude). */
  readonly validate: (input: {
    kind: AccessKind
    provider?: string
    secret?: string
    modelId: string
  }) => Effect.Effect<void, ValidationError>
  /** One commit to pi.agent; applies from the next request. `thinkingLevel: null` = the model's default. */
  readonly configure: (conversationId: string, change: { model: ModelRef; thinkingLevel?: ModelThinkingLevel | null }) => Effect.Effect<void, AgentError | NotFound | LeaseTimeout>
  /** The conversation's resolved model and level. */
  readonly agentOf: (conversationId: string) => Effect.Effect<{ model?: ModelRef; thinkingLevel: ModelThinkingLevel }, AgentError | NotFound | LeaseTimeout>
  /** Short title from the first user message and first reply, via a cheap model outside the conversation. `model` = fallback. */
  readonly title: (conversationId: string, model: ModelRef) => Effect.Effect<string, AgentError | NotFound | LeaseTimeout>
  /** Models available for the saved access (empty without access). */
  readonly listModels: () => Effect.Effect<ReadonlyArray<ModelSummary>, AgentError>
}

export interface AgentOptions {
  readonly lease?: Partial<LeaseOptions>
  /** Replaces the default anthropic/openai/openrouter providers (tests inject the faux provider). */
  readonly providers?: () => ReadonlyArray<Provider>
  /** Tests: replaces the durable storage opener (default: node sqlite in dataDir). */
  readonly openStorage?: (path: string) => Promise<Awaited<ReturnType<typeof openNodeSqliteStorage>>>
}

const defaultProviders = (): ReadonlyArray<Provider> => [anthropicProvider(), openaiProvider(), openrouterProvider()]

/** Auth only from our credential store: process.env and the filesystem are invisible to providers. */
const isolatedAuthContext: AuthContext = { env: async () => undefined, fileExists: async () => false }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'unknown error')
const toAgentError = (e: unknown) => new AgentError({ message: errMsg(e) })
const summary = (m: Model<any>): ModelSummary => ({
  provider: m.provider,
  modelId: m.id,
  name: m.name,
  reasoning: m.reasoning,
  thinkingLevels: getSupportedThinkingLevels(m),
})

/** Cheapest model per provider, used for auto-titles. */
const TITLE_MODELS: Record<string, string> = {
  'claude-code': 'claude-haiku-4-5-20251001',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-5-nano',
  openrouter: 'anthropic/claude-haiku-4.5',
}
const TITLE_TIMEOUT_MS = 30_000

const classify = (msg: string): ValidationFailure =>
  /401|403|unauthor|invalid.*(key|token|credential)|authentication|permission/i.test(msg)
    ? 'unauthorized'
    : /404|model.*(not found|does not exist)|unknown model/i.test(msg)
      ? 'model_not_found'
      : 'failed'

export class Agent extends Context.Service<Agent, AgentShape>()('piano/services/Agent') {
  static readonly make = (options: AgentOptions = {}) =>
    Layer.effect(
      Agent,
      Effect.gen(function*() {
        const { dataDir } = yield* AppConfig
        const access = yield* ModelAccess
        const claude = yield* ClaudeProvider
        const db = (yield* Effect.service(Db)) // lease row lives in app.sqlite
        const leaseOpts: LeaseOptions = {
          ...DEFAULT_LEASE,
          onLost: () => console.error('[piano] agent lease lost: another instance may take over'),
          ...options.lease,
        }
        const providers = options.providers ?? defaultProviders

        const claudeToken = async () => {
          const s = await Effect.runPromise(access.getSecret().pipe(Effect.orElseSucceed(() => undefined)))
          return s ? Redacted.value(s) : undefined
        }

        const buildModels = (credentials: CredentialStore, token: () => Promise<string | undefined>) =>
          Effect.gen(function*() {
            const models: MutableModels = createModels({ credentials, authContext: isolatedAuthContext })
            for (const p of providers()) models.setProvider(p)
            yield* claude.register(models, { token })
            return models as Models
          })

        // Lazy harness, opened under the lease; closed (then lease released) with the layer scope.
        const harnessScope = yield* Scope.make()
        yield* Effect.addFinalizer(() => Scope.close(harnessScope, Exit.void))
        const gate = Semaphore.makeUnsafe(1)
        let opened: Harness | undefined

        const openIn = Effect.gen(function*() {
          yield* acquireLease(db, leaseOpts).pipe(Effect.mapError((e) => (e._tag === 'DbError' ? toAgentError(e) : e)))
          const models = yield* buildModels(access.credentialStore, claudeToken)
          const harness = yield* Effect.acquireRelease(
            Effect.tryPromise({
              try: async () => {
                const storage = await (options.openStorage ?? openNodeSqliteStorage)(join(dataDir, 'durable.sqlite'))
                return Harness.open(storage, { models, registry: createRegistry() }, BACKGROUND_CONTEXT)
              },
              catch: toAgentError,
            }),
            (h) => Effect.promise(() => h.close(BACKGROUND_CONTEXT)).pipe(Effect.ignore),
          )
          harness.resume()
          return harness
        })
        // Each attempt gets a child scope: on failure it closes, releasing the lease and its renew fiber.
        const open = Effect.gen(function*() {
          const attempt = yield* Scope.fork(harnessScope)
          return yield* openIn.pipe(
            Scope.provide(attempt),
            Effect.onError((cause) => Scope.close(attempt, Exit.failCause(cause))),
          )
        })

        const harness: Effect.Effect<Harness, AgentError | LeaseTimeout> = Effect.suspend(() =>
          opened ? Effect.succeed(opened) : gate.withPermit(
            Effect.suspend(() => opened ? Effect.succeed(opened) : open.pipe(Effect.tap((h) => Effect.sync(() => (opened = h))))),
          )
        )

        const conversation = (id: string) =>
          Effect.gen(function*() {
            const h = yield* harness
            const n = Number(id)
            const c = Number.isInteger(n) ? yield* Effect.tryPromise({ try: () => h.conversation(n as ConversationId, BACKGROUND_CONTEXT), catch: toAgentError }) : undefined
            return c ?? (yield* new NotFound({ message: 'Chat not found' }))
          })

        const view = (v: { entries: readonly EntryRecord[]; before?: unknown; docs: Readonly<Record<string, JsonObject>> }): ChatView => ({
          entries: v.entries,
          before: v.before as number | undefined,
          live: v.docs['pi.live'],
        })

        return Agent.of({
          createChat: ({ model, thinkingLevel }) =>
            Effect.gen(function*() {
              const h = yield* harness
              const c = yield* Effect.tryPromise({
                try: () =>
                  h.createConversation(
                    { ownership: { kind: 'ownerless' }, agent: { model: { provider: model.provider, modelId: model.modelId }, ...(thinkingLevel ? { thinkingLevel } : {}) } },
                    BACKGROUND_CONTEXT,
                  ),
                catch: toAgentError,
              })
              return String(c.id)
            }),

          submit: (id, text, requestId) =>
            Effect.gen(function*() {
              const c = yield* conversation(id)
              yield* Effect.tryPromise({ try: () => c.submit({ type: 'input', content: text, requestId }, BACKGROUND_CONTEXT), catch: toAgentError })
            }),

          abort: (id) =>
            conversation(id).pipe(
              Effect.flatMap((c) => Effect.tryPromise({ try: () => c.abort(BACKGROUND_CONTEXT), catch: toAgentError })),
            ),

          waitIdle: (id) =>
            conversation(id).pipe(
              Effect.flatMap((c) => Effect.tryPromise({ try: () => c.waitForIdle(BACKGROUND_CONTEXT), catch: toAgentError })),
            ),

          entries: (id, { before, limit }) =>
            Effect.gen(function*() {
              const c = yield* conversation(id)
              const page = yield* Effect.tryPromise({
                try: () =>
                  c.entries(before === undefined ? {} : { maxEntryId: (before - 1) as never }, limit + 1, undefined, BACKGROUND_CONTEXT),
                catch: toAgentError,
              })
              // Default order is newest first.
              return { entries: page.items.slice(0, limit).reverse(), hasMore: page.items.length > limit }
            }),

          watch: (id, opts) =>
            Stream.unwrap(
              Effect.gen(function*() {
                const c = yield* conversation(id)
                return Stream.callback<ChatView, AgentError>(
                  Effect.fnUntraced(function*(queue) {
                    const w = yield* Effect.acquireRelease(
                      Effect.tryPromise({
                        try: () => c.watch(BACKGROUND_CONTEXT, opts?.from === undefined ? undefined : { from: opts.from as never }),
                        catch: toAgentError,
                      }),
                      (w) => Effect.promise(() => w.stop()),
                    )
                    Queue.offerUnsafe(queue, view(w.value))
                    w.start(async (call) => {
                      if (call.kind === 'value') Queue.offerUnsafe(queue, view(call.value))
                    })
                    // Harness closed or watch failed: end the stream.
                    void w.closed.then((end) => {
                      if (end.kind === 'failed' || end.kind === 'listener_error') Queue.failCauseUnsafe(queue, Cause.fail(toAgentError(end.error)))
                      else Queue.endUnsafe(queue)
                    })
                  }),
                )
              }),
            ),

          configure: (id, { model, thinkingLevel }) =>
            conversation(id).pipe(
              Effect.flatMap((c) =>
                Effect.tryPromise({
                  try: () => c.configure({ model: { provider: model.provider, modelId: model.modelId }, ...(thinkingLevel !== undefined ? { thinkingLevel } : {}) }, BACKGROUND_CONTEXT),
                  catch: toAgentError,
                })
              ),
            ),

          agentOf: (id) =>
            conversation(id).pipe(
              Effect.flatMap((c) => Effect.tryPromise({ try: () => c.agent(BACKGROUND_CONTEXT), catch: toAgentError })),
              Effect.map((a) => ({ ...(a.model ? { model: { provider: a.model.provider, modelId: a.model.modelId } } : {}), thinkingLevel: a.thinkingLevel })),
            ),

          title: (id, fallback) =>
            Effect.gen(function*() {
              const c = yield* conversation(id)
              const page = yield* Effect.tryPromise({ try: () => c.entries({ order: 'ascending' }, 20, undefined, BACKGROUND_CONTEXT), catch: toAgentError })
              const msgs = toMessages(page.items)
              const text = (role: string) =>
                msgs.find((m) => m.role === role && m.parts.some((p) => p.type === 'text'))?.parts.filter((p) => p.type === 'text').map((p) => p.text).join('') ?? ''
              const user = text('user')
              const reply = text('assistant')
              if (!user || !reply) return yield* new AgentError({ message: 'No exchange to title yet' })
              const models = yield* buildModels(access.credentialStore, claudeToken)
              const cheap = TITLE_MODELS[fallback.provider]
              const m = (cheap ? models.getModel(fallback.provider, cheap) : undefined) ?? models.getModel(fallback.provider, fallback.modelId)
              if (!m) return yield* new AgentError({ message: 'Title model unavailable' })
              const lowest = getSupportedThinkingLevels(m)[0]
              const result = yield* Effect.tryPromise({
                try: () =>
                  models.completeSimple(
                    m,
                    {
                      systemPrompt: 'Write a title of at most 6 words for this conversation. Reply with the title only.',
                      messages: [{ role: 'user', content: `User: ${user.slice(0, 2000)}\n\nAssistant: ${reply.slice(0, 2000)}`, timestamp: Date.now() }],
                    },
                    {
                      maxTokens: 200,
                      signal: AbortSignal.timeout(TITLE_TIMEOUT_MS),
                      ...(m.reasoning && lowest && lowest !== 'off' ? { reasoning: lowest } : {}),
                    },
                  ),
                catch: toAgentError,
              })
              if (result.stopReason === 'error' || result.stopReason === 'aborted') {
                return yield* new AgentError({ message: (result.errorMessage ?? 'title request failed').replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 300) })
              }
              const title = cleanTitle(result.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''))
              return title || (yield* new AgentError({ message: 'Empty title' }))
            }),

          validate: ({ kind, provider, secret, modelId }) =>
            Effect.gen(function*() {
              if (kind === 'claude_code' && !claude.available) {
                return yield* new ValidationError({ reason: 'unavailable', message: 'Claude subscription support is not available' })
              }
              const creds: CredentialStore = {
                read: async (p) => (kind === 'api_key' && p === provider && secret ? { type: 'api_key', key: secret } : undefined),
                list: async () => (kind === 'api_key' && provider ? [{ providerId: provider, type: 'api_key' }] : []),
                modify: async (_p, fn) => fn(undefined),
                delete: async () => {},
              }
              const models = yield* buildModels(creds, async () => (kind === 'claude_code' ? secret : undefined))
              const p = kind === 'api_key' ? provider : 'claude-code'
              const m = p ? models.getModel(p, modelId) : undefined
              if (!m) return yield* new ValidationError({ reason: 'model_not_found', message: 'Unknown model' })
              const result = yield* Effect.tryPromise({
                try: () =>
                  models.completeSimple(m, { messages: [{ role: 'user', content: 'Reply with: ok', timestamp: Date.now() }] }, { maxTokens: 16 }),
                catch: () => new ValidationError({ reason: 'failed', message: 'The request failed' }),
              })
              if (result.stopReason === 'error' || result.stopReason === 'aborted') {
                const reason = classify(result.errorMessage ?? '')
                // The provider's own error string (CLI/HTTP status text), never the credential. Truncated for the log.
                console.error(`[piano] validate ${p} failed (${reason}): ${(result.errorMessage ?? 'no message').replace(/sk-ant-[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 300)}`)
                return yield* new ValidationError({
                  reason,
                  message: reason === 'unauthorized' ? 'The provider rejected the credentials' : reason === 'model_not_found' ? 'The provider does not know this model' : 'The request failed',
                })
              }
            }),

          listModels: () =>
            Effect.gen(function*() {
              const a = yield* access.get().pipe(Effect.mapError(toAgentError))
              if (!a) return []
              const models = yield* buildModels(access.credentialStore, claudeToken)
              const list = yield* Effect.tryPromise({
                try: () => models.getAvailable(a.kind === 'api_key' ? (a.provider ?? undefined) : undefined),
                catch: toAgentError,
              })
              return list.map(summary)
            }),
        })
      }),
    )

  static readonly layer = Agent.make()
}
