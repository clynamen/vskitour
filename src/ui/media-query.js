// @ts-check
// Shared compact/touch media query, defined once so mobile.js and windows.js
// cannot drift apart (they previously each defined the identical query).
// Leaf module: imports nothing, so it cannot participate in a circular import
// and pulls no DOM-heavy import chain into its importers.
//
// The query mirrors the compact breakpoints in slope.css (the
// `@media (pointer: coarse), (max-width: 760px), (max-height: 540px)` block)
// and mobile.css; keep all three in sync when the breakpoints change.
// Like the previous per-module definitions, the MediaQueryList is created at
// import time, so importers need a matchMedia global (the browser provides
// one; headless tests must stub it before importing these modules).
export const compact = matchMedia('(pointer:coarse), (max-width:760px), (max-height:540px)')
