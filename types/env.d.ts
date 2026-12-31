// Minimal ambient declarations for opt-in JSDoc type checking (// @ts-check).
declare module 'three'
declare module 'three/addons/*'

declare class WebSocketPair {
  0: WebSocket
  1: WebSocket
}

declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string)
}

interface ResponseInit {
  webSocket?: WebSocket
}

interface Window {
  __stopLoadBoot?: () => void
  /** Defined inline in index.html; reveals the boot error box. */
  __showLoadError?: (err: any, heading?: string) => void
  /** Defined inline in index.html; stops the loading notices (calls __stopLoadBoot). */
  __stopLoadNotices?: () => void
  /** Debug hook assigned by src/ui/perf.js when the profiler initializes. */
  __vskitourPerf?: any
}
