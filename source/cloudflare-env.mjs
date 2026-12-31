import { loadEnvFile } from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))

/**
 * Read a required Cloudflare setting from the process environment or the
 * repository's gitignored .env file. Process values take precedence.
 *
 * @param {string} name
 * @param {string} [root]
 * @returns {string}
 */
export function requireCloudflareEnv(name, root = ROOT) {
  const file = path.join(root, '.env')
  try {
    loadEnvFile(file)
  } catch (error) {
    // Static-only commands and headless tests do not need local Cloudflare
    // credentials. Remote callers get the useful missing-setting error below.
    if (error?.code !== 'ENOENT') throw error
  }
  const value = process.env[name]
  if (value) return value
  throw new Error(
    `Missing ${name}. Set it in the environment or add ${name}=<value> to .env (see .env.example).`,
  )
}
