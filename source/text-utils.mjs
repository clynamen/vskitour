// Shared text utilities for the build scripts and the static contract tests.
// Leaf module: imports nothing.

// Strips block and line comments from JS source so contract tests can
// regex-scan the remaining code.
// KNOWN FLAW (flagged, intentionally not fixed here): the line-comment regex
// cannot distinguish `//` inside string literals, so a URL like
// 'https://example.com' in a string is truncated at the `//`. Callers accept
// this because the scanned sources keep URLs out of scanned positions.
export function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
}
