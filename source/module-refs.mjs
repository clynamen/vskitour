import { posix } from 'node:path'
import { init, parse } from 'es-module-lexer'

await init

// The lexer skips comments, strings and template text. Dynamic ranges include
// their quotes, while static imports and re-exports only span the path.
export function moduleRefs(file, source) {
  const refs = []
  for (const { n, d, s, e } of parse(source, file)[0]) {
    if (d === -2) continue // import.meta
    const dynamic = d >= 0
    if (n === undefined) throw Error(`Unstamped dynamic imports require string literals in ${file}`)
    const path = n.split('?')[0]
    const target = /^\.\.?\//.test(path) ? posix.join(posix.dirname(file), path) : null
    refs.push({
      specifier: n,
      target,
      dynamic,
      start: dynamic ? s + 1 : s,
      end: dynamic ? e - 1 : e,
    })
  }
  return refs
}
