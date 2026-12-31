import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ScreenHistory } from '../../src/ui/shared/core/screen-history'

test('Back and Forward restore the exact visit without browser navigation keys', () => {
  const savedHistory = Object.getOwnPropertyDescriptor(globalThis, 'history')
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const states: Parameters<ScreenHistory['follow']>[0][] = [null]
  let position = 0
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      scrollRestoration: 'auto',
      replaceState: (state: (typeof states)[number]) => (states[position] = structuredClone(state)),
      pushState: (state: (typeof states)[number]) => states.splice(++position, states.length, structuredClone(state)),
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} })
  const book = new ScreenHistory()
  const stop = book.start()
  try {
    const early = book.create('activity', { search: 'synthetic A' })
    early.scroll = 90
    book.push(early)
    const today = book.create('overview')
    book.push(today)
    const recent = book.create('activity', { search: 'synthetic B' })
    recent.scroll = 156
    book.push(recent)
    assert.equal(book.follow(states[--position])?.frame, today)
    assert.equal(book.follow(states[++position])?.frame, recent)
    assert.equal(book.follow(states[--position])?.frame, today)
    assert.equal(book.follow(states[--position])?.frame, early)
    assert.doesNotMatch(JSON.stringify(states), /synthetic|filters|scroll/)

    position += 2
    book.follow(states[position])
    book.openEditor(recent, 'form')
    const form = states[position]
    book.openEditor(recent, 'detail')
    assert.equal(book.current.editor, 'detail')
    assert.equal(states.length, 5)
    assert.equal(book.follow(states[--position])?.frame, recent)
    assert.equal(book.follow(states[++position])?.editor, 'detail')
    book.dropEditor(recent)
    assert.equal(book.follow(states[position])?.editor, undefined)
    assert.notDeepEqual(states[position], form)

    stop()
    const nextBook = new ScreenHistory()
    const newStop = nextBook.start()
    try {
      assert.equal(nextBook.follow(states[position - 1]), undefined)
    } finally {
      newStop()
    }
  } finally {
    stop()
    if (savedHistory) Object.defineProperty(globalThis, 'history', savedHistory)
    else Reflect.deleteProperty(globalThis, 'history')
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
