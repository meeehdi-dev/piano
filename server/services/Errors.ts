import { Schema } from 'effect'

// Shared domain errors. `run()` in server/utils/runtime.ts maps these by _tag:
// NotFound 404, BadRequest 400, Conflict 409; everything else is a 500.
// `message` is sent to the client for these: never put secrets in it.
export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', { message: Schema.String }) {}
export class BadRequest extends Schema.TaggedError<BadRequest>()('BadRequest', { message: Schema.String }) {}
/** Valid request, but the resource is busy (chat in use, sync running). */
export class Conflict extends Schema.TaggedError<Conflict>()('Conflict', { message: Schema.String }) {}
