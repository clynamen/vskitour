// Serve only the assets used by the game on a trusted local network.
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { readFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectStaticFiles } from './manifest.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 5174
const { allFiles } = await collectStaticFiles(root)
const files = new Set([...allFiles, 'sw.js'])
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
}
const addresses = Object.values(networkInterfaces())
  .flat()
  .filter(
    (i) => i.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
  )
const address =
  process.argv[2] ||
  addresses.find((i) => i.address.startsWith('192.168.'))?.address ||
  addresses[0]?.address
if (!addresses.some((i) => i.address === address) && address !== '127.0.0.1') {
  console.error('Connect to a trusted Wi-Fi network or specify your private IPv4 address.')
  process.exit(1)
}
createServer(async (req, res) => {
  let path = req.url.split('?')[0].slice(1)
  try {
    path = decodeURIComponent(path)
  } catch {
    // Malformed percent-encoding: keep the raw path, which matches no
    // manifest file and 404s exactly like an unknown path did before.
  }
  path = path || 'index.html'
  if (!files.has(path) || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
  try {
    // Resolve against the same configured root the manifest was collected
    // from, instead of a second URL-based base path.
    const bytes = await readFile(join(root, path))
    res.writeHead(200, {
      'Content-Type':
        path === 'LICENSE'
          ? 'text/plain; charset=utf-8'
          : mime[extname(path)] || 'application/octet-stream',
      'Content-Length': bytes.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(bytes)
  } catch (error) {
    // The manifest listed the file but the read failed (ENOENT, EACCES,
    // EMFILE, …) — log the real cause; the phone still gets a 404.
    console.warn('phone_server_read_failed', path, error instanceof Error ? error.message : error)
    res.writeHead(404).end()
  }
}).listen(PORT, address, () => {
  console.log('Open on the same Wi-Fi network → http://' + address + ':' + PORT + '/')
  console.log(
    'Note: offline mode (service worker) needs HTTPS, which plain HTTP on a LAN IP cannot provide.',
  )
  console.log(
    'To test offline on the phone, open the deployed https site once, then go offline and reload.',
  )
})
