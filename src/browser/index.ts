// @fajekrina/sdui-r/browser — browser implementations of the ports. The only
// module (with ./bridge) that touches window, fetch, WebCrypto and IndexedDB.

import { SduiError } from '../core/errors'
import { ScreenFactory, type ScreenProviderResult } from '../core/screen-factory'
import { base64Decode, concatBytes, toBytes, utf8String, type Bytes, type BytesLike } from '../core/bytes'
import { bundleBytes } from '../core/template'
import type { SduiProps, SduiValue } from '../core/value'
import type {
  CacheCipher, CacheStore, NamedRequest, NetworkClient, Navigator, SignatureVerifier, ViewportPort
} from '../ports'

// MARK: - Network

/// How the app bundle maps a request NAME to an endpoint. Payloads only ever
/// name a request; method and path live here (an allow-list in the bundle).
export interface Endpoint {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /// path under `baseUrl`; `{param}` segments are filled from params (URL-encoded)
  path: string
}

export interface FetchClientOptions {
  baseUrl: string
  endpoints: Record<string, Endpoint>
  /// Called before every request — token pattern B: a short-lived access token
  /// fetched from the host (bridge) and kept only in memory. `refresh: true`
  /// after a 401, so an expired token is replaced once and the request retried.
  getHeaders?: (options: { refresh: boolean }) => Promise<Record<string, string>> | Record<string, string>
  /// `omit` (default; bearer tokens from `getHeaders`) or `same-origin` (a BFF session
  /// cookie; pair it with an `X-CSRF-Token` from `getHeaders`). `include` is never used.
  credentials?: 'omit' | 'same-origin'
  /// e.g. `() => ({ traceparent })` — joins the browser trace to the backend
  traceHeaders?: () => Record<string, string>
  fetchImpl?: typeof fetch
}

/// `NetworkClient` over `fetch`. Unknown request names fail closed
/// (`unknownRequest`); non-2xx becomes `SduiError.http(status, errorMessage, errorCode)`.
export function fetchNetworkClient(options: FetchClientOptions): NetworkClient {
  const base = options.baseUrl.replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const credentials = checkCredentials(options.credentials ?? 'omit')
  return {
    async perform(request: NamedRequest, params: SduiProps, opts = {}): Promise<Bytes> {
      const endpoint = options.endpoints[request.rawValue]
      if (!endpoint) throw SduiError.unknownRequest(request.rawValue)
      const { url, body } = buildRequest(base, endpoint, params)
      const send = async (refresh: boolean) => {
        const headers: Record<string, string> = { Accept: 'application/json', ...(options.traceHeaders?.() ?? {}), ...(await options.getHeaders?.({ refresh }) ?? {}) }
        if (body !== undefined) headers['Content-Type'] = 'application/json'
        // one key per user tap + request: a retried or doubled submit is dropped server-side
        if (opts.idempotencyKey && endpoint.method !== 'GET') headers['Idempotency-Key'] = opts.idempotencyKey
        return doFetch(url, { method: endpoint.method, headers, body, signal: opts.signal, credentials })
      }
      let response: Response
      try {
        response = await send(false)
        if (response.status === 401 && options.getHeaders) response = await send(true)
      } catch {
        throw SduiError.network(null)
      }
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (!response.ok) throw httpError(response.status, bytes)
      return bytes
    }
  }
}

/// Fill `{param}` path segments. Fails closed: a missing/empty value, or a dot
/// segment (`.`, `..`, which `encodeURIComponent` leaves intact and a URL parser
/// would resolve to another endpoint), rejects the request before it is sent.
function buildRequest(base: string, endpoint: Endpoint, params: SduiProps): { url: string; body?: string } {
  const rest: Record<string, SduiValue> = { ...params }
  const path = endpoint.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name: string) => {
    const value = rest[name]
    delete rest[name]
    const text = value === null || value === undefined || typeof value === 'object' ? '' : String(value).trim()
    if (text === '' || text === '.' || text === '..') throw SduiError.schema(`path parameter "${name}" is missing or not allowed`)
    return encodeURIComponent(text)
  })
  if (endpoint.method === 'GET' || endpoint.method === 'DELETE') {
    const query = Object.entries(rest)
      .filter(([, v]) => v !== null && typeof v !== 'object')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&')
    return { url: `${base}${path}${query ? `?${query}` : ''}` }
  }
  return { url: `${base}${path}`, body: JSON.stringify(rest) }
}

/// universal-service error contract: `{errorDesc, errorCode, errorMessage}`; older `{error}`.
function httpError(status: number, bytes: Uint8Array): SduiError {
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
    const message = typeof body.errorMessage === 'string' ? body.errorMessage : typeof body.error === 'string' ? body.error : undefined
    const code = typeof body.errorCode === 'string' ? body.errorCode : undefined
    return SduiError.http(status, message, code)
  } catch {
    return SduiError.http(status)
  }
}

/// A screen provider for universal-service: `GET {baseUrl}/client/page/{merchantId}/{key}`.
/// Use with `screenFactory.registerFallback(...)`.
/// @deprecated Serves the A1 page channel. Use `specScreenProvider` (spec screens, versioned URLs).
export function universalScreenProvider(options: { baseUrl: string; merchantId: string; signed?: boolean; getHeaders?: FetchClientOptions['getHeaders']; fetchImpl?: typeof fetch }) {
  const base = options.baseUrl.replace(/\/$/, '')
  const doFetch = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  return async (key: string, opts: { signal?: AbortSignal } = {}): Promise<Bytes> => {
    const url = `${base}/client/page/${encodeURIComponent(options.merchantId)}/${encodeURIComponent(key)}${options.signed ? '?signed=true' : ''}`
    let response: Response
    try {
      response = await doFetch(url, { headers: { Accept: 'application/json', ...(await options.getHeaders?.({ refresh: false }) ?? {}) }, signal: opts.signal })
    } catch {
      throw SduiError.network(null)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (response.status === 404) throw SduiError.unknownScreen(key)
    if (!response.ok) throw httpError(response.status, bytes)
    return bytes
  }
}

// MARK: - Spec screen delivery

/// Where each delivery operation is — the channel's paths, no default (same-origin path or
/// absolute URL). Placeholders: `{space}` (the merchant id), `{key}`, `{sequence}` (a page
/// release: the number of the manifest's `v<n>`), `{version}` (a template release). E.g.
/// `screen: '/bff/sdui/screens/{space}/{key}'`, `screenRelease: '/bff/sdui/screens/{space}/{key}/v{sequence}'`.
export interface DeliveryRoutes {
  /// a page's live release: `{space}`, `{key}`
  screen?: string
  /// one page release (the manifest names it): `{space}`, `{key}`, `{sequence}`
  screenRelease?: string
  /// one template release: `{space}`, `{key}`, `{version}`
  template?: string
  /// a space's manifest: `{space}`
  manifest?: string
}

export interface SpecDeliveryOptions {
  /// the channel's paths of the operations this loader calls (checked when it is made)
  routes: DeliveryRoutes
  merchantId: string
  /// default `same-origin` (CDN or BFF on the app's origin); `include` is never used
  credentials?: 'omit' | 'same-origin'
  /// e.g. `() => ({ traceparent })` — joins the browser trace to the backend
  traceHeaders?: () => Record<string, string>
  fetchImpl?: typeof fetch
  /// v2.8 — the languages the app wants, most wanted first: sent as `Accept-Language`, so
  /// delivery answers each page in the first one it has (else the page's default)
  languages?: () => readonly string[]
}

/// `Accept-Language` for `languages` (most wanted first, falling q-values); undefined for none
export function acceptLanguage(languages: readonly string[]): string | undefined {
  const tags = languages.filter((l) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(l)).slice(0, 6)
  if (tags.length === 0) return undefined
  return tags.map((t, i) => (i === 0 ? t : `${t};q=${(1 - i / 10).toFixed(1)}`)).join(', ')
}

// a manifest version names a page release `v<n>`: anything else fails closed
const RELEASE = /^v([1-9][0-9]{0,9})$/
const NEEDS = { screen: ['space', 'key'], screenRelease: ['space', 'key', 'sequence'], template: ['space', 'key', 'version'], manifest: ['space'] } as const

/// the path builder of one operation: the route must name exactly its placeholders
function route(routes: DeliveryRoutes, op: keyof typeof NEEDS): (vars: Record<string, string | number>) => string {
  const path = routes?.[op]
  const needs: readonly string[] = NEEDS[op]
  const names = typeof path === 'string' ? [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!) : []
  if (!path || needs.some((n) => !names.includes(n)) || names.some((n) => !needs.includes(n))) {
    throw new TypeError(`routes.${op}: a path with ${needs.map((n) => `{${n}}`).join(', ')}`)
  }
  return (vars) => path.replace(/\{(\w+)\}/g, (_, n: string) => encodeURIComponent(String(vars[n])))
}

/// the page path: the release the manifest names, else the live one
function pagePath(screen: ReturnType<typeof route>, release: ReturnType<typeof route>, space: string, key: string, version: string | undefined): string {
  if (version === undefined) return screen({ space, key })
  const m = RELEASE.exec(version)
  if (!m) throw SduiError.schema(`manifest version "${version}" is not a page release v<n>`)
  return release({ space, key, sequence: m[1]! })
}

/// The screen factory for spec screens: every key resolves through `routes.screenRelease`
/// when the applied manifest names a release `v<n>` (immutable, CDN-cacheable forever), else
/// `routes.screen` (latest; revalidated). Responses are passed to the engine as-is, so in
/// `signed` mode they must be envelopes. 404 → `unknownScreen`.
export function specScreenProvider(options: SpecDeliveryOptions): ScreenFactory {
  const get = deliveryGet(options)
  const screen = route(options.routes, 'screen')
  const release = route(options.routes, 'screenRelease')
  return new ScreenFactory().registerFallback(async (key, opts): Promise<ScreenProviderResult> => {
    const path = pagePath(screen, release, options.merchantId, key, opts.version)
    // unversioned revalidation: If-None-Match → 304 keeps the cached screen
    const response = await get(path, opts.signal, opts.etag)
    if (response.status === 304) return { notModified: true }
    if (response.status === 404) throw SduiError.unknownScreen(key)
    return { bytes: response.bytes, etag: response.etag }
  })
}

/// **sdui-r delivery** — the screen factory for template + value screens. For each key:
/// 1. the value set: `routes.screenRelease` (the manifest's release, immutable) or
///    `routes.screen` (latest, `If-None-Match`);
/// 2. the template release it names: `routes.template` (immutable; kept in memory, so a
///    value-only change never downloads the template again);
/// 3. both handed to the engine as one `{ template, values }` bundle — each part verified there.
///
/// The template reference is read from the (not yet verified) value set only to build a
/// URL; the engine rejects the bundle if the verified value set names another template.
export function templateScreenProvider(options: SpecDeliveryOptions & { templateCacheSize?: number }): ScreenFactory {
  const get = deliveryGet(options)
  const screen = route(options.routes, 'screen')
  const release = route(options.routes, 'screenRelease')
  const templatePath = route(options.routes, 'template')
  const templates = new Map<string, string>()
  const limit = Math.max(1, options.templateCacheSize ?? 32)
  const template = async (key: string, version: number, signal?: AbortSignal): Promise<string> => {
    const id = `${key}/v${version}`
    const hit = templates.get(id)
    if (hit !== undefined) { templates.delete(id); templates.set(id, hit); return hit }   // LRU touch
    const response = await get(templatePath({ space: options.merchantId, key, version }), signal)
    if (response.status === 404) throw SduiError.unknownScreen(`template ${id}`)
    const text = utf8String(response.bytes)
    templates.set(id, text)
    if (templates.size > limit) templates.delete(templates.keys().next().value!)
    return text
  }
  return new ScreenFactory().registerFallback(async (key, opts): Promise<ScreenProviderResult> => {
    const path = pagePath(screen, release, options.merchantId, key, opts.version)
    const response = await get(path, opts.signal, opts.etag)
    if (response.status === 304) return { notModified: true }
    if (response.status === 404) throw SduiError.unknownScreen(key)
    const valuesText = utf8String(response.bytes)
    const ref = templateRefOf(valuesText)
    return { bytes: bundleBytes(await template(ref.key, ref.version, opts.signal), valuesText), etag: response.etag }
  })
}

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,127}$/

/// `values.template` of a value set (plain, or inside an envelope), shape-checked so it
/// can only ever become `{identifier}/v{integer}`.
function templateRefOf(valuesText: string): { key: string; version: number } {
  try {
    let doc = JSON.parse(valuesText) as Record<string, unknown>
    if (typeof doc.payload === 'string') {
      const inner = base64Decode(doc.payload)
      if (!inner) throw new Error('payload')
      doc = JSON.parse(utf8String(inner)) as Record<string, unknown>
    }
    const ref = (doc.values as { template?: { key?: unknown; version?: unknown } } | undefined)?.template
    if (typeof ref?.key === 'string' && IDENTIFIER.test(ref.key) && Number.isInteger(ref.version) && (ref.version as number) >= 1) {
      return { key: ref.key, version: ref.version as number }
    }
  } catch { /* fall through */ }
  throw SduiError.decode('value set without a valid template reference')
}

/// The manifest loader for `createEngine({ manifestLoader })`: `GET routes.manifest`.
/// The engine verifies the (signed) manifest and rejects an older `sequence`.
export function specManifestLoader(options: SpecDeliveryOptions): () => Promise<Bytes> {
  const get = deliveryGet(options)
  const path = route(options.routes, 'manifest')({ space: options.merchantId })
  return async () => {
    const response = await get(path)
    if (response.status === 404) throw httpError(404, response.bytes)
    return response.bytes
  }
}

function deliveryGet(options: SpecDeliveryOptions) {
  const doFetch = options.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init))
  const credentials = checkCredentials(options.credentials ?? 'same-origin')
  return async (path: string, signal?: AbortSignal, etag?: string): Promise<{ status: number; bytes: Bytes; etag?: string }> => {
    const headers: Record<string, string> = { Accept: 'application/json', ...(options.traceHeaders?.() ?? {}) }
    if (etag) headers['If-None-Match'] = etag
    const language = acceptLanguage(options.languages?.() ?? [])
    if (language) headers['Accept-Language'] = language
    let response: Response
    try {
      response = await doFetch(path, { headers, credentials, signal })
    } catch {
      throw SduiError.network(null)
    }
    if (response.status === 304) return { status: 304, bytes: new Uint8Array() }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok && response.status !== 404) throw httpError(response.status, bytes)
    return { status: response.status, bytes, etag: response.headers.get('ETag') ?? undefined }
  }
}

function checkCredentials(value: string): 'omit' | 'same-origin' {
  if (value !== 'omit' && value !== 'same-origin') throw new TypeError(`credentials must be 'omit' or 'same-origin'`)
  return value
}

// MARK: - Signature verification (WebCrypto Ed25519)

/// Ed25519 verifier over WebCrypto. The 32-byte raw public key is imported (and
/// so validated) once. Where WebCrypto lacks Ed25519 (older WebViews), pass a
/// `SignatureVerifier` backed by a JS implementation such as `@noble/ed25519`.
export async function webCryptoEd25519(publicKey: Uint8Array, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<SignatureVerifier> {
  if (publicKey.length !== 32) throw new TypeError('Ed25519 public key must be 32 bytes')
  const key = await subtle.importKey('raw', new Uint8Array(publicKey), { name: 'Ed25519' }, false, ['verify'])
  return {
    async verify(payload, signature) {
      try {
        return await subtle.verify({ name: 'Ed25519' }, key, new Uint8Array(signature), new Uint8Array(payload))
      } catch {
        return false
      }
    }
  }
}

// MARK: - Cache (IndexedDB + AES-GCM)

/// Persistent, origin-isolated cache in IndexedDB. Only verified screen payloads
/// are stored — never API responses or form values.
export function indexedDbStore(databaseName = 'sdui', factory: IDBFactory = globalThis.indexedDB): CacheStore {
  const storeName = 'screens'
  let db: Promise<IDBDatabase> | undefined
  const open = () => (db ??= new Promise((resolve, reject) => {
    const req = factory.open(databaseName, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(storeName)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
  const run = async <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const database = await open()
    return new Promise<T>((resolve, reject) => {
      const tx = database.transaction(storeName, mode)
      const req = op(tx.objectStore(storeName))
      tx.oncomplete = () => resolve(req.result as T)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  }
  const safe = (key: string) => key.length > 0 && !key.includes('/') && key !== '.' && key !== '..'
  return {
    async data(key) {
      if (!safe(key)) return undefined
      try {
        const value = await run<unknown>('readonly', (s) => s.get(key))
        return value instanceof Uint8Array ? value : value instanceof ArrayBuffer ? new Uint8Array(value) : undefined
      } catch { return undefined }
    },
    async store(data, key) {
      if (!safe(key)) return
      try { await run('readwrite', (s) => s.put(data, key)) } catch { /* best effort */ }
    },
    async remove(key) {
      if (!safe(key)) return
      try { await run('readwrite', (s) => s.delete(key)) } catch { /* best effort */ }
    }
  }
}

/// Opt-in AES-GCM at-rest encryption (`nonce ‖ ciphertext ‖ tag`). Keep the key
/// non-extractable; the host may derive it per install.
export function aesGcmCipher(key: CryptoKey, subtle: SubtleCrypto = globalThis.crypto.subtle): CacheCipher {
  return {
    async seal(plaintext) {
      try {
        const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12))
        const sealed = await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, new Uint8Array(plaintext))
        return concatBytes(nonce, new Uint8Array(sealed))
      } catch { throw SduiError.decryptionFailed() }
    },
    async open(ciphertext) {
      try {
        if (ciphertext.length < 28) throw new Error('too short')
        return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: ciphertext.slice(0, 12) }, key, ciphertext.slice(12)))
      } catch { throw SduiError.decryptionFailed() }
    }
  }
}

export function generateAesKey(subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) as Promise<CryptoKey>
}

// MARK: - Navigation + viewport

export interface BrowserNavigatorOptions {
  /// your router; SDUI never guesses URLs
  navigate?: Navigator['navigate']
  /// allow-listed link names → URLs (anything else is ignored)
  links?: Record<string, string>
}

/// `dismiss` → `history.back()`, `openLink` → the allow-listed URL in a new tab.
export function browserNavigator(options: BrowserNavigatorOptions = {}): Navigator {
  return {
    navigate: options.navigate ?? (() => {}),
    dismiss: () => window.history.back(),
    refresh: () => {},
    openLink: (name) => {
      const url = options.links?.[name]
      if (url && /^https:\/\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
    }
  }
}

/// The window's width, for `screen.variants`.
export function windowViewport(): ViewportPort {
  return {
    width: () => window.innerWidth,
    subscribe(listener) {
      let last = window.innerWidth < 600
      const onResize = () => {
        const compact = window.innerWidth < 600
        if (compact !== last) { last = compact; listener() }
      }
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }
  }
}

export interface BrowserPortsOptions {
  baseUrl: string
  merchantId?: string
  endpoints?: Record<string, Endpoint>
  getHeaders?: FetchClientOptions['getHeaders']
  navigate?: Navigator['navigate']
  links?: Record<string, string>
}

/// All browser ports in one call, ready for `createEngine` / `ActionDispatcher`.
export function browserPorts(options: BrowserPortsOptions) {
  return {
    network: fetchNetworkClient({ baseUrl: options.baseUrl, endpoints: options.endpoints ?? {}, getHeaders: options.getHeaders }),
    navigator: browserNavigator({ navigate: options.navigate, links: options.links }),
    viewport: windowViewport(),
    store: indexedDbStore(),
    screenProvider: options.merchantId
      ? universalScreenProvider({ baseUrl: options.baseUrl, merchantId: options.merchantId, getHeaders: options.getHeaders })
      : undefined
  }
}

export function hasBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined'
}

export { toBytes, type BytesLike }
