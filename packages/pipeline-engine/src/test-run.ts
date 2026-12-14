// Machine checks the reviewer does not grade. Delivered *.test.mjs files run under
// node --test. A secret-shaped string in a delivered file is a lint failure.
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { join } from 'path'
import type { CheckResult } from '@ai-worker/shared'

const SECRET_TEXT = /AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9]{20,}/
const TEST_FILE = /\.test\.(mjs|cjs|js)$/

export function scanSecrets(files: { path: string; content: string }[]): CheckResult {
  const hits = files.filter((file) => SECRET_TEXT.test(file.content)).map((file) => file.path)
  return hits.length
    ? { id: 'secret-scan', status: 'fail', detail: `secret-looking text in ${hits.join(', ')}` }
    : { id: 'secret-scan', status: 'pass', detail: 'no secret-looking text in delivered files' }
}

function runNodeTests(paths: string[], cwd: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', ...paths], { cwd, env: { ...process.env, FORCE_COLOR: '0' } })
    let out = ''
    const add = (chunk: Buffer) => {
      out += chunk.toString('utf8')
      if (out.length > 8000) out = out.slice(-6000)
    }
    child.stdout.on('data', add)
    child.stderr.on('data', add)
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, detail: 'node --test timed out after 20s' })
    }, 20000)
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, detail: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const tail = out.trim().split('\n').slice(-8).join('\n')
      resolve(code === 0
        ? { ok: true, detail: `pass (${paths.length} file(s))` }
        : { ok: false, detail: `exit ${code}\n${tail}`.slice(0, 500) })
    })
  })
}

/** Run unit tests that agents delivered, and scan those files for secrets. No test file is `unchecked`, not a pass. */
export async function inspectDelivered(deliverablesDir: string, files: { path: string; content: string }[]): Promise<CheckResult[]> {
  const results: CheckResult[] = [scanSecrets(files)]
  const tests = files.filter((file) => TEST_FILE.test(file.path))
  if (!tests.length) {
    results.push({ id: 'test-run', status: 'unchecked', detail: 'No *.test.mjs file was delivered, so unit tests were not run.' })
    return results
  }
  const paths = tests.map((file) => join(deliverablesDir, file.path))
  const missing = paths.filter((file) => !existsSync(file))
  if (missing.length) {
    results.push({ id: 'test-run', status: 'fail', detail: `missing on disk: ${missing.map((file) => file.slice(deliverablesDir.length + 1)).join(', ')}` })
    return results
  }
  const ran = await runNodeTests(paths, deliverablesDir)
  results.push({ id: 'test-run', status: ran.ok ? 'pass' : 'fail', detail: ran.detail })
  return results
}

/** A failed machine check overrides an approval. An unchecked test does not. */
export function ensureMachineVerdict(output: string, checks: CheckResult[]): string {
  const failed = checks.filter((check) => check.status === 'fail')
  if (!failed.length) return output
  const why = failed.map((check) => `${check.id}: ${check.detail}`).join('\n')
  return `${output}\n\n# Machine check\n${why}\nVERDICT: REJECT\n`
}
