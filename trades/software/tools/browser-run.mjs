#!/usr/bin/env node
// Browser simulator for the software tester.
//
//   node browser-run.mjs find
//   node browser-run.mjs run <scenario.json> [shotsDir]
//
// A scenario is JSON:
//   {
//     "name": "sign-up",
//     "feature": "sign-up",
//     "acceptance": "acceptance.json",     // planner's pass criteria, required
//     "featureMap": "features.map.json",   // where the feature is, and how to open it
//     "serve": "ui",                       // folder of HTML, or
//     "baseUrl": "http://127.0.0.1:4000",  // an already running local app, or
//     "launch": { "cmd": "node", "args": ["server.mjs"] },
//     "steps": [
//       { "do": "goto", "path": "/" },
//       { "do": "expect", "text": "Sign up" },
//       { "do": "click", "text": "Sign up" },
//       { "do": "fill", "label": "Email", "value": "ada@example.com" },
//       { "do": "click", "role": "button", "name": "Create" },
//       { "do": "expect", "text": "Check your inbox" },
//       { "do": "screenshot", "name": "after-create" }
//     ]
//   }
//
// "serve" is relative to the scenario file, then to the project root.
// "launch" starts node server.mjs, or pnpm/npm run dev|start|preview|serve,
// waits until localhost answers, then stops the process.
// Pass lines come from acceptance.json (the planner), not from the tester.
// Only localhost / 127.0.0.1 / ::1. No password fields. No pay, purchase,
// checkout, delete, or deploy clicks. A skip is allowed only with a written
// reason and no steps: { "name": "api", "skip": "No page in this task." }
// Screenshots land in shotsDir and in <project>/reports/ui/<feature>/latest.
// The last line is RESULT: PASS or RESULT: FAIL.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SECRET = /password|passwd|otp|cvv|cvc|cardnumber|credit[- ]?card|secret/i
const BLOCKED = /\b(pay|purchase|checkout|delete|deploy|transfer)\b/i
const LOCAL_HOST = new Set(['localhost', '127.0.0.1', '::1'])
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
}

export function assertLocalHttp(value) {
  let url
  try { url = new URL(String(value)) } catch { throw new Error(`not a URL: ${value}`) }
  if (url.username || url.password) throw new Error('URLs must not carry a username or password')
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`only http(s) on localhost, not ${url.protocol}`)
  if (!LOCAL_HOST.has(url.hostname)) throw new Error(`only localhost, not ${url.hostname}`)
  return url.toString()
}

/** True when target stays inside root. A missing leaf is judged from its nearest existing parent. */
export function contained(root, target) {
  const base = realpathSync(root)
  let abs = resolve(root, target)
  const rest = []
  while (!existsSync(abs)) {
    rest.unshift(basename(abs))
    const parent = dirname(abs)
    if (parent === abs) break
    abs = parent
  }
  let real = existsSync(abs) ? realpathSync(abs) : abs
  if (rest.length) real = join(real, ...rest)
  return real === base || real.startsWith(base + sep)
}

function targetOf(step, index) {
  const n = index + 1
  if (step.selector) return { kind: 'css', value: String(step.selector) }
  if (step.role) {
    if (!step.name) throw new Error(`step ${n}: role needs name`)
    return { kind: 'role', value: String(step.role), name: String(step.name) }
  }
  if (step.label) return { kind: 'label', value: String(step.label) }
  if (step.text && (step.do === 'click' || step.do === 'fill')) return { kind: 'text', value: String(step.text) }
  throw new Error(`step ${n}: needs selector, role + name, label, or text`)
}

function guardTarget(target, verb) {
  const blob = `${target.kind} ${target.value} ${target.name ?? ''}`
  if (SECRET.test(blob)) throw new Error(`${verb} refused: password, payment, and secret fields are not filled or clicked`)
  if (verb === 'click' && BLOCKED.test(blob)) throw new Error('click refused: pay, purchase, checkout, delete, deploy, and transfer stay with a person')
}

function normalizeStep(step, index) {
  if (!step || typeof step !== 'object') throw new Error(`step ${index + 1} is not an object`)
  const verb = String(step.do || step.action || '')
  const known = ['goto', 'click', 'fill', 'expect', 'absent', 'screenshot']
  if (!known.includes(verb)) throw new Error(`step ${index + 1}: unknown do "${verb}"`)
  const out = { do: verb, name: step.name ? String(step.name).slice(0, 40) : '' }
  if (verb === 'goto') {
    if (!step.path && !step.url) throw new Error(`step ${index + 1}: goto needs path or url`)
    if (step.url) out.url = assertLocalHttp(step.url)
    if (step.path) {
      const path = String(step.path)
      if (path.length > 300) throw new Error(`step ${index + 1}: path is too long`)
      out.path = path
    }
    return out
  }
  if (verb === 'screenshot') return out
  if (verb === 'expect' || verb === 'absent') {
    const text = step.text == null ? '' : String(step.text)
    if (!text.trim()) throw new Error(`step ${index + 1}: ${verb} needs text`)
    if (text.length > 200) throw new Error(`step ${index + 1}: text is too long`)
    out.text = text
    if (step.selector || step.role || step.label) out.scope = targetOf(step, index)
    return out
  }
  const target = targetOf(step, index)
  guardTarget(target, verb === 'fill' ? 'fill' : 'click')
  out.target = target
  if (verb === 'fill') {
    if (step.value == null) throw new Error(`step ${index + 1}: fill needs value`)
    out.value = String(step.value).slice(0, 500)
  }
  return out
}

/** Parse a scenario file's JSON. Throws a short Error the report can quote. */
export function parseScenario(raw, fileDir) {
  let data
  try { data = JSON.parse(raw) } catch (e) { throw new Error(`scenario is not JSON: ${e.message}`) }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('scenario must be a JSON object')
  const name = String(data.name || '').trim()
  if (!name || name.length > 80) throw new Error('scenario name is required (max 80 characters)')
  if (data.skip != null) {
    const skip = String(data.skip).trim()
    if (skip.length < 20) throw new Error('skip needs a reason of at least 20 characters')
    if (data.serve || data.baseUrl || data.launch || (Array.isArray(data.steps) && data.steps.length)) {
      throw new Error('skip cannot include serve, baseUrl, launch, or steps')
    }
    return { name, skip, steps: [], fileDir }
  }
  if (data.serve && data.baseUrl) throw new Error('use either serve or baseUrl, not both')
  if (data.serve && data.launch) throw new Error('use either serve or launch, not both')
  if (data.baseUrl && data.launch) throw new Error('launch picks the port; do not also set baseUrl')
  if (data.launch && (typeof data.launch !== 'object' || Array.isArray(data.launch))) throw new Error('launch must be an object')
  if (data.baseUrl) assertLocalHttp(String(data.baseUrl))
  if (!Array.isArray(data.steps) || data.steps.length < 1) throw new Error('scenario needs at least one step, or a skip reason')
  if (data.steps.length > 25) throw new Error('scenario has more than 25 steps')
  const steps = data.steps.map(normalizeStep)
  const hasUrl = steps.some((s) => s.url)
  if (!data.serve && !data.baseUrl && !data.launch && !hasUrl) throw new Error('scenario needs serve, baseUrl, launch, or a goto url')
  return {
    name,
    serve: data.serve ? String(data.serve) : undefined,
    baseUrl: data.baseUrl ? String(data.baseUrl).replace(/\/$/, '') : undefined,
    launch: data.launch || undefined,
    feature: data.feature ? String(data.feature) : undefined,
    acceptance: data.acceptance ? String(data.acceptance) : undefined,
    featureMap: data.featureMap ? String(data.featureMap) : undefined,
    rawSteps: data.steps.map((step) => ({ ...step })),
    steps,
    failOnConsole: data.failOnConsole === true,
    fileDir,
  }
}

function describe(step) {
  if (step.do === 'goto') return `goto ${step.url || step.path}`
  if (step.do === 'screenshot') return `screenshot ${step.name || ''}`.trim()
  if (step.do === 'expect' || step.do === 'absent') return `${step.do} ${JSON.stringify(step.text)}`
  const t = step.target
  const who = t.kind === 'role' ? `role=${t.value} name=${JSON.stringify(t.name)}` : `${t.kind}=${t.value}`
  if (step.do === 'fill') return `fill ${who}`
  return `click ${who}`
}

function shotFile(dir, n, name) {
  const slug = (name || 'step').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'step'
  return join(dir, `${String(n).padStart(2, '0')}-${slug}.png`)
}

function pageUrl(scenario, step) {
  if (step.url) return step.url
  if (!step.path) throw new Error('goto needs path or url')
  if (!scenario.baseUrl) throw new Error('goto path needs serve or baseUrl')
  if (/^https?:\/\//i.test(step.path)) return assertLocalHttp(step.path)
  const origin = new URL(scenario.baseUrl).origin
  const path = step.path.startsWith('/') ? step.path : `/${step.path}`
  return assertLocalHttp(origin + path)
}

/**
 * Run steps against a page. The page speaks { goto, click, fill, hasText, screenshot, consoleErrors }.
 * shotsDir is created. The first failed step stops the run.
 */
export async function runScenario(scenario, page) {
  if (scenario.skip) {
    return { name: scenario.name, ok: true, skipped: scenario.skip, base: undefined, steps: [], shots: [], consoleErrors: [] }
  }
  if (!scenario.shotsDir) throw new Error('shotsDir is required')
  mkdirSync(scenario.shotsDir, { recursive: true })
  const steps = []
  const shots = []
  for (let i = 0; i < scenario.steps.length; i++) {
    const step = scenario.steps[i]
    const n = i + 1
    const label = describe(step)
    try {
      if (step.do === 'goto') await page.goto(pageUrl(scenario, step))
      else if (step.do === 'click') await page.click(step.target)
      else if (step.do === 'fill') await page.fill(step.target, step.value)
      else if (step.do === 'expect') {
        if (!await page.hasText(step.text, step.scope, true)) throw new Error(`text not on the page: ${JSON.stringify(step.text)}`)
      } else if (step.do === 'absent') {
        if (await page.hasText(step.text, step.scope, false)) throw new Error(`text should be absent: ${JSON.stringify(step.text)}`)
      }
      const file = shotFile(scenario.shotsDir, n, step.name || step.do)
      await page.screenshot(file)
      shots.push(file)
      steps.push({ n, ok: true, label, shot: file })
    } catch (e) {
      let shot
      try {
        shot = shotFile(scenario.shotsDir, n, 'fail')
        await page.screenshot(shot)
        shots.push(shot)
      } catch { shot = undefined }
      steps.push({ n, ok: false, label, shot, error: e.message })
      break
    }
  }
  let reproduced = false
  if (steps.every((s) => s.ok) && scenario.bugSeen?.length) {
    reproduced = await bugStillVisible(scenario, page, steps, shots)
  }
  let properties
  if (!reproduced && steps.every((s) => s.ok) && scenario.properties?.length) {
    properties = await runProperties(scenario, page, steps, shots)
  }
  if (!reproduced && steps.every((s) => s.ok) && scenario.checks?.length) {
    await runChecks(scenario, page, steps, shots)
  }
  const consoleErrors = typeof page.consoleErrors === 'function' ? await page.consoleErrors() : []
  const trace = typeof page.trace === 'function' ? await page.trace() : []
  if (scenario.failOnConsole && consoleErrors.length && steps.every((s) => s.ok)) {
    steps.push({ n: steps.length + 1, ok: false, label: 'console', error: consoleErrors[0] })
  }
  return {
    name: scenario.name,
    ok: !reproduced && steps.length > 0 && steps.every((s) => s.ok),
    reproduced,
    base: scenario.baseUrl,
    featureId: scenario.featureId,
    properties,
    steps,
    shots,
    consoleErrors,
    trace,
  }
}

async function bugStillVisible(scenario, page, steps, shots) {
  for (const text of scenario.bugSeen) {
    if (!(await page.hasText(text, undefined, false))) continue
    const n = steps.length + 1
    let shot
    try {
      shot = shotFile(scenario.shotsDir, n, 'before')
      await page.screenshot(shot)
      shots.push(shot)
    } catch { shot = undefined }
    steps.push({ n, ok: false, label: `bug visible ${JSON.stringify(text)}`, shot, error: 'reproduced, not fixed' })
    return true
  }
  return false
}

async function runChecks(scenario, page, steps, shots) {
  for (const step of scenario.checks) {
    const n = steps.length + 1
    const label = describe(step)
    try {
      if (step.do === 'expect') {
        if (!(await page.hasText(step.text, step.scope, true))) throw new Error(`text not on the page: ${JSON.stringify(step.text)}`)
      } else if (step.do === 'absent') {
        if (await page.hasText(step.text, step.scope, false)) throw new Error(`text should be absent: ${JSON.stringify(step.text)}`)
      } else throw new Error(`acceptance check cannot be ${step.do}`)
      const file = shotFile(scenario.shotsDir, n, step.name || `check-${step.do}`)
      await page.screenshot(file)
      shots.push(file)
      steps.push({ n, ok: true, label, shot: file })
    } catch (e) {
      let shot
      try {
        shot = shotFile(scenario.shotsDir, n, 'fail')
        await page.screenshot(shot)
        shots.push(shot)
      } catch { shot = undefined }
      steps.push({ n, ok: false, label, shot, error: e.message })
      return
    }
  }
}

async function runProperties(scenario, page, steps, shots) {
  let passed = 0
  let total = 0
  for (let p = 0; p < scenario.properties.length; p++) {
    const prop = scenario.properties[p]
    for (const sample of prop.samples) {
      total++
      const n = steps.length + 1
      const shown = JSON.stringify(sample).slice(0, 48)
      const label = `property ${p + 1} sample ${shown}`
      try {
        if (prop.fill) {
          const target = prop.fill.kind === 'css' ? { kind: 'css', value: prop.fill.value } : { kind: 'label', value: prop.fill.value }
          guardTarget(target, 'fill')
          await page.fill(target, sample)
        }
        if (prop.then) {
          const target = targetOf(prop.then, n - 1)
          guardTarget(target, 'click')
          await page.click(target)
        }
        if (!(await page.hasText(prop.mustSee, undefined, true))) throw new Error(`text not on the page: ${JSON.stringify(prop.mustSee)}`)
        const file = shotFile(scenario.shotsDir, n, `property-${p + 1}`)
        await page.screenshot(file)
        shots.push(file)
        steps.push({ n, ok: true, label, shot: file })
        passed++
      } catch (e) {
        let shot
        try {
          shot = shotFile(scenario.shotsDir, n, 'property-fail')
          await page.screenshot(shot)
          shots.push(shot)
        } catch { shot = undefined }
        steps.push({ n, ok: false, label, shot, error: e.message })
        return `${passed}/${total}`
      }
    }
  }
  return `${passed}/${total}`
}

export function formatReport(result) {
  const lines = [`scenario: ${result.name}`]
  if (result.featureId || result.feature) lines.push(`feature: ${result.featureId || result.feature}`)
  if (result.acceptance) lines.push(`acceptance: ${result.acceptance}`)
  if (result.authoredBy) lines.push(`authoredBy: ${result.authoredBy}`)
  if (result.ruler) lines.push(`ruler: ${result.ruler}`)
  if (result.selfGraded != null) lines.push(`selfGraded: ${result.selfGraded ? 'yes' : 'no'}`)
  if (result.launched) lines.push(`launched: ${result.launched}`)
  if (result.base) lines.push(`base: ${result.base}`)
  if (result.driver) lines.push(`driver: ${result.driver}`)
  if (result.reportDir) lines.push(`report: ${result.reportDir}`)
  if (result.skipped) lines.push(`skipped: ${result.skipped}`)
  if (result.reproduced != null && !result.skipped) lines.push(`reproduced: ${result.reproduced ? 'yes' : 'no'}`)
  if (result.properties) lines.push(`properties: ${result.properties}`)
  for (const s of result.steps ?? []) {
    lines.push(`${s.n} ${s.ok ? 'PASS' : 'FAIL'} ${s.label}${s.error ? ` — ${s.error}` : ''}`)
    if (s.shot) lines.push(`   shot: ${s.shot}`)
  }
  if (result.consoleErrors?.length) {
    lines.push('console:')
    for (const c of result.consoleErrors.slice(0, 8)) lines.push(`- ${String(c).slice(0, 200)}`)
  }
  if (result.trace?.length) {
    lines.push('trace:')
    for (const line of result.trace.slice(0, 8)) lines.push(`- ${String(line).slice(0, 200)}`)
  }
  lines.push(`RESULT: ${result.ok ? 'PASS' : 'FAIL'}`)
  return lines.join('\n')
}

const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'vendor'])

export function findScenarios(cwd) {
  const out = []
  const walk = (dir, depth) => {
    if (depth < 0 || out.length >= 80) return
    let list = []
    try { list = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const d of list) {
      if (d.name.startsWith('.') || SKIP_DIR.has(d.name)) continue
      const p = join(dir, d.name)
      if (d.isDirectory()) walk(p, depth - 1)
      else if (d.name.endsWith('.scenario.json')) out.push(relative(cwd, p).split(sep).join('/'))
    }
  }
  walk(cwd, 8)
  return out.sort()
}

function resolveServe(cwd, scenario) {
  const rel = scenario.serve
  const picks = isAbsolute(rel) ? [resolve(rel)] : [resolve(scenario.fileDir, rel), resolve(cwd, rel)]
  for (const abs of picks) {
    if (!contained(cwd, abs)) continue
    if (existsSync(abs) && statSync(abs).isDirectory()) return abs
  }
  if (picks.some((abs) => !contained(cwd, abs)) && picks.every((abs) => !contained(cwd, abs))) {
    throw new Error(`serve folder is outside the project: ${rel}`)
  }
  throw new Error(`serve folder not found: ${rel}`)
}

function safeFile(root, urlPath) {
  let decoded
  try { decoded = decodeURIComponent(urlPath.split('?')[0]) } catch { return null }
  const rel = decoded.replace(/^\/+/, '')
  if (rel.split('/').some((p) => p === '..' || p.startsWith('.') || p === 'node_modules')) return null
  const abs = resolve(root, rel)
  const base = resolve(root)
  if (abs !== base && !abs.startsWith(base + sep)) return null
  return abs
}

function serveStatic(root) {
  const server = createServer((req, res) => {
    const raw = safeFile(root, req.url || '/')
    const send = (file) => {
      res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' })
      createReadStream(file).pipe(res)
    }
    const miss = (code) => { res.writeHead(code); res.end(code === 403 ? 'forbidden' : 'not found') }
    if (!raw) return miss(403)
    let file = raw
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
    if (!existsSync(file) || !statSync(file).isFile()) {
      if (!extname(raw)) file = join(root, 'index.html')
      if (!existsSync(file) || !statSync(file).isFile()) return miss(404)
    }
    send(file)
  })
  return new Promise((done, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => done({ server, port: server.address().port }))
  })
}

function candidateRoots() {
  const roots = []
  const add = (dir) => {
    if (!dir) return
    const withSlash = dir.endsWith('/') || dir.endsWith('\\') ? dir : `${dir}/`
    if (!roots.includes(withSlash)) roots.push(withSlash)
  }
  add(process.env.AI_WORKER_BROWSER_MODULES)
  try { add(JSON.parse(readFileSync(join(homedir(), '.codegpt', 'runtime.json'), 'utf8'))?.modulesRoot) } catch { /* none */ }
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i++) {
    add(dir)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  add(process.cwd())
  return roots
}

/** An installed Chrome or Edge, for playwright-core (which downloads no browser of its own). */
export function systemBrowser() {
  const env = process.env
  const list = process.platform === 'win32'
    ? [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap((base) => [
        join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      ])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium']
  return list.find((f) => existsSync(f))
}

export function loadChromium() {
  const names = ['playwright', 'patchright', 'playwright-core']
  for (const root of candidateRoots()) {
    for (const name of names) {
      try {
        const mod = createRequire(root)(name)
        const chromium = mod?.chromium ?? mod?.default?.chromium
        if (!chromium) continue
        let pinned = ''
        try { pinned = chromium.executablePath() } catch { /* channel build may have none */ }
        const fromEnv = process.env.AI_WORKER_BROWSER_PATH
        const executablePath = (fromEnv && existsSync(fromEnv) && fromEnv)
          || (pinned && existsSync(pinned) && pinned)
          || systemBrowser()
          || undefined
        return { chromium, via: `${name} (${root})`, executablePath }
      } catch { /* try the next package */ }
    }
  }
  throw new Error('No playwright, patchright or playwright-core module found. Run pnpm install in AI-worker, install playwright, or open the editor once so its browser runtime is recorded.')
}

function locator(page, target) {
  if (target.kind === 'role') return page.getByRole(target.value, { name: target.name, exact: true })
  if (target.kind === 'label') return page.getByLabel(target.value, { exact: true })
  if (target.kind === 'text') return page.getByText(target.value, { exact: true })
  return page.locator(target.value)
}

function wrap(page) {
  const errors = []
  const http = []
  page.on('pageerror', (e) => errors.push(String(e?.message || e)))
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()) })
  page.on('response', (res) => { if (res.status() >= 400) http.push(`${res.status()} ${res.url()}`) })
  return {
    async goto(url) { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 }) },
    async click(target) { await locator(page, target).click({ timeout: 8000 }) },
    async fill(target, value) { await locator(page, target).fill(value, { timeout: 8000 }) },
    async hasText(text, scope, wait) {
      const root = scope ? locator(page, scope) : page.locator('body')
      if (!wait) {
        const body = await root.innerText({ timeout: 8000 }).catch(() => '')
        return body.includes(text)
      }
      try {
        await root.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: 8000 })
        return true
      } catch { return false }
    },
    async screenshot(file) { await page.screenshot({ path: file, fullPage: true }) },
    async consoleErrors() { return [...errors] },
    async trace() { return http.map((line) => `http ${line}`) },
  }
}

function freePort() {
  return new Promise((done, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

/** pnpm 11 installs before every script. A failing postinstall then exits before the app listens. */
export function launchEnv(port, cmd) {
  const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', BROWSER: 'none', EXPO_NO_TELEMETRY: '1' }
  if (cmd === 'pnpm') env.pnpm_config_verify_deps_before_run = 'false'
  return env
}

/** Prefer the port this launch picked. A dev server that was already up stays out of the list. */
export function launchUrls(port, printed, busyPorts) {
  const urls = [`http://127.0.0.1:${port}/`]
  for (const raw of printed) {
    const url = String(raw).replace(/localhost/gi, '127.0.0.1').replace(/\[::1\]/gi, '127.0.0.1').replace(/\/$/, '') + '/'
    if (!urls.includes(url)) urls.push(url)
  }
  return urls.filter((url) => {
    const match = url.match(/:(\d+)\//)
    const n = match ? Number(match[1]) : 0
    return n === Number(port) || !busyPorts.has(n)
  })
}

/** Keep the dependency error, not the tail of a pnpm stack trace. */
export function launchFailureDetail(log) {
  const lines = String(log || '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((line) => line.trim()).filter(Boolean)
  const useful = lines.filter((line) => /ERR_|ERROR\]|error:|failed|Failed to|ELIFECYCLE/i.test(line) && !/DeprecationWarning|trace-deprecation/.test(line))
  const body = (useful.length ? useful.slice(-6) : lines.slice(-4)).join(' ')
  return body.slice(-500) || 'no output'
}

function portUp(port) {
  return fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual' }).then((res) => res.status < 500).catch(() => false)
}

function startLaunch(scenario, cwd) {
  return freePort().then(async (port) => {
    const busy = new Set()
    if (port !== 8081 && await portUp(8081)) busy.add(8081)
    return new Promise((resolve, reject) => {
    let log = ''
    const child = spawn(scenario.launchSpec.cmd, scenario.launchSpec.args, {
      cwd: scenario.launchSpec.cwd || cwd,
      env: launchEnv(port, scenario.launchSpec.cmd),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const add = (buf) => {
      log += buf.toString('utf8')
      if (log.length > 8000) log = log.slice(-8000)
    }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const killChild = () => { try { child.kill('SIGTERM') } catch { /* already gone */ } }
    const onStop = () => { killChild(); process.exit(1) }
    process.once('SIGTERM', onStop)
    process.once('SIGINT', onStop)
    const kill = () => {
      process.off('SIGTERM', onStop)
      process.off('SIGINT', onStop)
      killChild()
    }
    const launched = `${scenario.launchSpec.cmd} ${scenario.launchSpec.args.join(' ')}`
    const deadline = Date.now() + 60000
    const tick = async () => {
      if (child.exitCode != null) {
        kill()
        reject(new Error(`app exited ${child.exitCode} before it answered. ${launchFailureDetail(log)}`))
        return
      }
      const printed = log.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+/gi) ?? []
      const urls = launchUrls(port, printed, busy)
      for (const url of urls) {
        try {
          const res = await fetch(url, { redirect: 'manual' })
          if (res.status < 500) {
            resolve({ base: url.replace(/\/$/, ''), launched, kill })
            return
          }
        } catch { /* not listening yet */ }
      }
      if (Date.now() > deadline) {
        kill()
        reject(new Error(`app did not answer within 60s. ${launchFailureDetail(log)}`))
        return
      }
      setTimeout(tick, 400)
    }
    tick()
    })
  })
}

async function runWithBrowser(scenario, cwd) {
  let live = scenario
  let server
  let killLaunch
  if (scenario.launchSpec) {
    const started = await startLaunch(scenario, cwd)
    killLaunch = started.kill
    live = { ...scenario, baseUrl: started.base, launched: started.launched }
  } else if (scenario.serve) {
    const root = resolveServe(cwd, scenario)
    server = await serveStatic(root)
    live = { ...scenario, baseUrl: `http://127.0.0.1:${server.port}` }
  }
  const { chromium, via, executablePath } = loadChromium()
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const result = await runScenario(live, wrap(page))
    result.driver = via
    if (live.launched) result.launched = live.launched
    return result
  } finally {
    await browser.close()
    if (server) await new Promise((done) => server.server.close(done))
    if (killLaunch) killLaunch()
  }
}

async function loadChecker() {
  const candidates = []
  if (process.env.AI_WORKER_UI_CHECK) candidates.push(process.env.AI_WORKER_UI_CHECK)
  const walk = (start) => {
    let dir = start
    for (let i = 0; i < 8; i++) {
      candidates.push(join(dir, 'packages/pipeline-engine/dist/ui-check.js'))
      candidates.push(join(dir, 'node_modules/@ai-worker/pipeline-engine/dist/ui-check.js'))
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  walk(dirname(fileURLToPath(import.meta.url)))
  walk(process.cwd())
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return import(pathToFileURL(candidate).href)
  }
  throw new Error('ui-check module not found. Build @ai-worker/pipeline-engine so dist/ui-check.js exists.')
}

async function persist(checker, cwd, shots, result) {
  mkdirSync(shots, { recursive: true })
  result.reportDir = `reports/ui/${checker.reportSlug(result.featureId || result.name)}/latest`
  if (result.selfGraded == null) result.selfGraded = false
  const text = formatReport(result)
  const json = { ...result }
  writeFileSync(join(shots, 'report.txt'), text)
  writeFileSync(join(shots, 'report.json'), JSON.stringify(json, null, 2))
  checker.publishReport({
    projectRoot: cwd,
    name: result.name,
    featureId: result.featureId,
    ok: Boolean(result.ok),
    reproduced: Boolean(result.reproduced),
    acceptanceRel: result.acceptance,
    authoredBy: result.authoredBy,
    launched: result.launched,
    base: result.base,
    text,
    json,
    shots: result.shots || [],
  })
  return text
}

function invokedDirectly() {
  const arg = process.argv[1]
  if (!arg) return false
  return import.meta.url === pathToFileURL(resolve(arg)).href
}

async function main() {
  const [cmd, a1, a2] = process.argv.slice(2)
  if (cmd === 'find') {
    const found = findScenarios(process.cwd())
    console.log(found.length ? found.join('\n') : '(no scenarios)')
    return
  }
  if (cmd !== 'run' || !a1) {
    console.log('usage:\n  node browser-run.mjs find\n  node browser-run.mjs run <scenario.json> [shotsDir]')
    process.exit(2)
  }
  const cwd = realpathSync(process.cwd())
  const scenarioPath = resolve(cwd, a1)
  if (!contained(cwd, scenarioPath) || !existsSync(scenarioPath)) {
    console.log(`scenario: ${a1}\nscenario is outside the project or missing\nRESULT: FAIL`)
    process.exit(1)
  }
  let parsed
  try {
    parsed = parseScenario(readFileSync(scenarioPath, 'utf8'), dirname(scenarioPath))
  } catch (e) {
    console.log(`scenario: ${basename(scenarioPath)}\n${e.message}\nRESULT: FAIL`)
    process.exit(1)
  }
  const shots = a2 ? resolve(cwd, a2) : join(dirname(scenarioPath), '.browser-shots')
  if (!contained(cwd, shots)) {
    console.log(`scenario: ${parsed.name}\nshots folder is outside the project\nRESULT: FAIL`)
    process.exit(1)
  }
  parsed.shotsDir = shots
  let result
  if (parsed.skip) {
    result = await runScenario(parsed, {})
    const text = formatReport(result)
    mkdirSync(shots, { recursive: true })
    writeFileSync(join(shots, 'report.txt'), text)
    writeFileSync(join(shots, 'report.json'), JSON.stringify(result, null, 2))
    console.log(text)
    process.exit(0)
  }
  if (parsed.serve) {
    try { resolveServe(cwd, parsed) }
    catch (e) {
      console.log(`scenario: ${parsed.name}\n${e.message}\nRESULT: FAIL`)
      process.exit(1)
    }
  }
  let checker
  try { checker = await loadChecker() }
  catch (e) {
    console.log(`scenario: ${parsed.name}\n${e.message}\nRESULT: FAIL`)
    process.exit(1)
  }
  try {
    const prepared = checker.prepareScenario({
      name: parsed.name,
      steps: parsed.rawSteps,
      feature: parsed.feature,
      acceptance: parsed.acceptance,
      featureMap: parsed.featureMap,
      launch: parsed.launch,
      fileDir: parsed.fileDir,
      projectRoot: cwd,
    })
    parsed.steps = prepared.steps.map((step, i) => normalizeStep(step, i))
    parsed.checks = prepared.checks.map((step, i) => normalizeStep(step, parsed.steps.length + i))
    parsed.bugSeen = prepared.bugSeen
    parsed.properties = prepared.properties
    parsed.featureId = prepared.featureId
    parsed.acceptance = prepared.acceptanceRel || '(missing)'
    parsed.authoredBy = prepared.acceptance?.authoredBy
    parsed.ruler = prepared.rulerHash
    parsed.launchSpec = prepared.launch
    parsed.selfGraded = false
  } catch (e) {
    result = {
      name: parsed.name, ok: false, selfGraded: true, acceptance: '(missing)',
      steps: [{ n: 1, ok: false, label: 'acceptance', error: e.message }], shots: [], consoleErrors: [],
    }
    console.log(await persist(checker, cwd, shots, result))
    process.exit(1)
  }
  try { result = await runWithBrowser(parsed, cwd) }
  catch (e) {
    result = { name: parsed.name, ok: false, selfGraded: false, featureId: parsed.featureId, acceptance: parsed.acceptance, authoredBy: parsed.authoredBy, steps: [{ n: 1, ok: false, label: 'browser', error: e.message }], shots: [], consoleErrors: [] }
  }
  result.featureId = result.featureId || parsed.featureId
  result.acceptance = parsed.acceptance
  result.authoredBy = parsed.authoredBy
  result.ruler = parsed.ruler
  result.selfGraded = false
  console.log(await persist(checker, cwd, shots, result))
  process.exit(result.ok ? 0 : 1)
}

if (invokedDirectly()) {
  main().catch((e) => {
    console.log(`scenario: (failed to start)\n${e.message}\nRESULT: FAIL`)
    process.exit(1)
  })
}
