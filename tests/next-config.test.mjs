import assert from 'node:assert/strict'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const configUrl = pathToFileURL(resolve('next.config.mjs')).href
let counter = 0
async function load(env) {
  const saved = { ...process.env }
  delete process.env.BACKEND_API_URL
  delete process.env.NEXT_PUBLIC_BACKEND_API_URL
  Object.assign(process.env, env)
  try {
    const { default: config } = await import(`${configUrl}?case=${counter++}`)
    return { config, rewrites: await config.rewrites() }
  } finally {
    process.env = saved
  }
}

test('without BACKEND_API_URL no proxy is configured (local development talks to the backend directly)', async () => {
  const { config, rewrites } = await load({})
  assert.deepEqual(rewrites, [])
  assert.deepEqual(config.env, {})
  assert.equal(config.images.unoptimized, false)
  assert.deepEqual(config.images.remotePatterns, [{
    protocol: 'http',
    hostname: 'localhost',
    port: '4000',
    pathname: '/api/**',
  }])
})

test('local image optimization is enabled only for a loopback backend in development', async () => {
  const { config: localDevConfig } = await load({ NODE_ENV: 'development' })
  assert.equal(localDevConfig.images.dangerouslyAllowLocalIP, true)

  const { config: remoteDevConfig } = await load({ NODE_ENV: 'development', BACKEND_API_URL: 'https://haat-backend.onrender.com' })
  assert.equal(remoteDevConfig.images.dangerouslyAllowLocalIP, false)

  const { config: productionLocalConfig } = await load({ NODE_ENV: 'production', BACKEND_API_URL: 'http://127.0.0.1:4000' })
  assert.equal(productionLocalConfig.images.dangerouslyAllowLocalIP, false)
})

test('BACKEND_API_URL proxies /api/* to the backend, tolerating a trailing slash', async () => {
  for (const value of ['https://haat-backend.onrender.com', 'https://haat-backend.onrender.com/']) {
    const { rewrites } = await load({ BACKEND_API_URL: value })
    assert.deepEqual(rewrites, [{ source: '/api/:path*', destination: 'https://haat-backend.onrender.com/api/:path*' }])
  }
})

test('the proxy only exposes /api and forwards everything (no header or cookie filtering)', async () => {
  const { rewrites } = await load({ BACKEND_API_URL: 'https://haat-backend.onrender.com' })
  assert.equal(rewrites.length, 1)
  assert.equal(rewrites[0].has, undefined)
  assert.equal(rewrites[0].missing, undefined)
  assert.ok(!rewrites[0].destination.includes('/health'))
})

test('browser code defaults to same-origin URLs when the proxy is on, unless a public URL is set explicitly', async () => {
  assert.deepEqual((await load({ BACKEND_API_URL: 'https://b.onrender.com' })).config.env, { NEXT_PUBLIC_BACKEND_API_URL: '' })
  assert.deepEqual((await load({ BACKEND_API_URL: 'https://b.onrender.com', NEXT_PUBLIC_BACKEND_API_URL: 'http://localhost:4000' })).config.env, {})
})

test('security headers are still applied to every route', async () => {
  const { config } = await load({ BACKEND_API_URL: 'https://b.onrender.com' })
  const [rule] = await config.headers()
  assert.equal(rule.source, '/(.*)')
  assert.ok(rule.headers.some((h) => h.key === 'Strict-Transport-Security'))
  assert.ok(rule.headers.some((h) => h.key === 'X-Frame-Options' && h.value === 'DENY'))
  assert.ok(rule.headers.some((h) => h.key === 'Permissions-Policy' && h.value.includes('camera=(self)')))
})

test('the image optimizer is limited to the configured backend API origin', async () => {
  const { config } = await load({ BACKEND_API_URL: 'https://haat-backend.onrender.com/base/' })
  assert.deepEqual(config.images.remotePatterns, [{
    protocol: 'https',
    hostname: 'haat-backend.onrender.com',
    port: '',
    pathname: '/base/api/**',
  }])
})
