import { expect, it } from 'vitest'
import type { ChatStatus } from '../shared/types/chat'
import { finished } from '../app/utils/finished'

const prev = (o: Record<string, ChatStatus>) => new Map(Object.entries(o))
const next = (o: Record<string, ChatStatus>) => Object.entries(o).map(([id, status]) => ({ id, status }) as never)

it('running -> done', () => expect(finished(prev({ a: 'running' }), next({ a: 'done' }))).toEqual(['a']))
it('blocked -> done', () => expect(finished(prev({ a: 'blocked' }), next({ a: 'done' }))).toEqual(['a']))
it('running -> idle', () => expect(finished(prev({ a: 'running' }), next({ a: 'idle' }))).toEqual(['a']))
it('idle -> done is not a finish', () => expect(finished(prev({ a: 'idle' }), next({ a: 'done' }))).toEqual([]))
it('new id', () => expect(finished(prev({ a: 'running' }), next({ a: 'running', b: 'done' }))).toEqual([]))
it('first load', () => expect(finished(new Map(), next({ a: 'done' }))).toEqual([]))
it('deleted id', () => expect(finished(prev({ a: 'running' }), next({}))).toEqual([]))
it('accepts a map', () => expect(finished(prev({ a: 'running' }), prev({ a: 'done' }))).toEqual(['a']))
