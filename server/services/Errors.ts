import { Schema } from 'effect'

// Shared domain errors. `run()` in server/utils/runtime.ts maps these by _tag:
// NotFound 404, BadRequest 400, Unauthorized 401; everything else is a 500.
// `message` is sent to the client for the first three: never put secrets in it.
export class NotFound extends Schema.TaggedError<NotFound>()('NotFound', { message: Schema.String }) {}
export class BadRequest extends Schema.TaggedError<BadRequest>()('BadRequest', { message: Schema.String }) {}
export class Unauthorized extends Schema.TaggedError<Unauthorized>()('Unauthorized', { message: Schema.String }) {}
