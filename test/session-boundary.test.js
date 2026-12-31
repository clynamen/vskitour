import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { stripComments } from '../source/text-utils.mjs'
import { walkJsFiles } from '../source/walk.mjs'

const OWNER = 'src/sim/session.js'
const DIRECT_WRITE =
  /\b(session|s)((?:\.[A-Za-z_$][\w$]*)+|\[[^\]\n]+\])\s*(?:\+=|-=|\*=|\/=|=(?![=>])|\+\+|--)/g
const OBJECT_ASSIGN = /\bObject\.assign\(\s*(session|s)\s*,/g
const ALIAS_DECLARATION =
  /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(session|s)(\.(?:run|caught|turn|transition|jump|state|slideReport|lastRelease|pivot|follower|slipBody)(?:\.[A-Za-z_$][\w$]*)*)/g

function lineAt(source, index) {
  return source.slice(0, index).split('\n').length
}

function assignmentPattern(alias) {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(
    `\\b${escaped}((?:\\.[A-Za-z_$][\\w$]*)+|\\[[^\\]\\n]+\\])\\s*(?:\\+=|-=|\\*=|\\/=|=(?![=>])|\\+\\+|--)`,
    'g',
  )
}

test('session state has one production mutation boundary', async () => {
  const violations = []
  const files = await walkJsFiles('src', 'src')
  for (const file of files) {
    if (file === OWNER) continue
    const source = stripComments(await readFile(file, 'utf8'))
    // `s` is also used for shader objects. Only treat it as a session alias
    // when the file explicitly destructures `session: s`; `session` itself is
    // unambiguous and is checked in every source file.
    const hasSessionAlias = /\bsession\s*:\s*s\b/.test(source)
    for (const match of source.matchAll(DIRECT_WRITE)) {
      if (match[1] === 's' && !hasSessionAlias) continue
      violations.push(`${file}:${lineAt(source, match.index)} direct ${match[0].trim()}`)
    }
    for (const match of source.matchAll(OBJECT_ASSIGN)) {
      if (match[1] === 's' && !hasSessionAlias) continue
      violations.push(`${file}:${lineAt(source, match.index)} Object.assign bypass`)
    }
    // Catch writes through a local alias of a session-owned nested object,
    // while permitting read-only aliases used by the simulation code.
    for (const match of source.matchAll(ALIAS_DECLARATION)) {
      if (match[2] === 's' && !hasSessionAlias) continue
      const alias = match[1]
      for (const write of source.matchAll(assignmentPattern(alias))) {
        violations.push(`${file}:${lineAt(source, write.index)} aliased ${write[0].trim()}`)
      }
    }
  }
  assert.deepEqual(violations, [], 'session writes must go through src/sim/session.js commands')
})

test('frame simulation does not bypass session wrappers for mutable physics state', async () => {
  const source = stripComments(await readFile('src/ui/skier-simulator.js', 'utf8'))
  assert.doesNotMatch(
    source,
    /import\s*\{[^}]*\b(?:advanceFall|advanceImpact|advanceJump|carry)\b[^}]*\}\s*from/,
  )
  for (const method of ['advanceFall', 'advanceImpact', 'advanceJump', 'carryCaught']) {
    assert.match(
      source,
      new RegExp(`\\bs\\.${method}\\(`),
      `${method} must use its session wrapper`,
    )
  }
})
