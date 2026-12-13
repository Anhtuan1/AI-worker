// Server part of the Git plugin: runs git in a project folder.
import { execFile } from 'node:child_process'

const git = (cwd, args, timeout = 60000) => new Promise((resolve, reject) => {
  execFile('git', args, { cwd, timeout, maxBuffer: 20 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
    if (err) reject(new Error((stderr || err.message).trim())); else resolve(stdout)
  })
})

export function activate(ctx) {
  const r = ctx.router
  const dir = (req) => ctx.resolve(String(req.query.project ?? req.body?.project ?? ''))
  const local = (req, res) => { if (ctx.isLocal(req)) return true; res.status(403).json({ error: 'Only from the computer itself' }); return false }
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req, res)) } catch (e) { res.status(400).json({ error: e.message }) } }
  const json = (req, res, next) => { if (req.method === 'POST' && !req.body) { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { req.body = JSON.parse(b || '{}') } catch { req.body = {} } next() }) } else next() }
  r.use(json)

  r.get('/status', wrap(async (req) => {
    const cwd = dir(req)
    try { await git(cwd, ['rev-parse', '--is-inside-work-tree']) } catch { return { repo: false } }
    const out = await git(cwd, ['status', '--porcelain=v1', '-b', '-uall', '-z'])
    const parts = out.split('\0').filter(Boolean)
    let branch = '', ahead = 0, behind = 0
    const files = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (p.startsWith('## ')) {
        const m = /^## (?:No commits yet on )?([^.\s]+)(?:\.\.\.\S+)?(?: \[(?:ahead (\d+))?(?:, )?(?:behind (\d+))?\])?/.exec(p)
        if (m) { branch = m[1]; ahead = +(m[2] ?? 0); behind = +(m[3] ?? 0) }
        continue
      }
      const x = p[0], y = p[1], path = p.slice(3)
      let from
      if (x === 'R' || x === 'C') from = parts[++i]
      files.push({ path, from, index: x, work: y })
    }
    return { repo: true, branch, ahead, behind, files: files.slice(0, 2000), truncated: files.length > 2000 }
  }))
  r.get('/diff', wrap(async (req) => {
    const cwd = dir(req), path = String(req.query.path ?? ''), staged = req.query.staged === '1'
    let d = await git(cwd, ['diff', '--no-color', ...(staged ? ['--cached'] : []), '--', path]).catch(() => '')
    if (!d && !staged) {
      // untracked: show the whole file as added
      d = await git(cwd, ['diff', '--no-color', '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', path]).catch((e) => e.message)
    }
    return { diff: d.length > 400000 ? d.slice(0, 400000) + '\n… (cut)' : d }
  }))
  r.get('/log', wrap(async (req) => {
    const out = await git(dir(req), ['log', '-n', '30', '--pretty=format:%h%x1f%an%x1f%ar%x1f%s']).catch(() => '')
    return { commits: out.split('\n').filter(Boolean).map((l) => { const [hash, author, when, subject] = l.split('\x1f'); return { hash, author, when, subject } }) }
  }))
  r.post('/stage', wrap(async (req, res) => { if (!local(req, res)) return; const paths = req.body.paths ?? []; await git(dir(req), ['add', '-A', '--', ...(paths.length ? paths : ['.'])]); return { ok: true } }))
  r.post('/unstage', wrap(async (req, res) => { if (!local(req, res)) return; const paths = req.body.paths ?? []; await git(dir(req), ['reset', '-q', 'HEAD', '--', ...(paths.length ? paths : ['.'])]).catch(() => git(dir(req), ['rm', '--cached', '-r', '-q', '--', ...paths])); return { ok: true } }))
  r.post('/commit', wrap(async (req, res) => {
    if (!local(req, res)) return
    const msg = String(req.body.message ?? '').trim()
    if (!msg) throw new Error('Write a commit message')
    const cwd = dir(req)
    if (req.body.all) await git(cwd, ['add', '-A'])
    const out = await git(cwd, ['commit', '-m', msg])
    ctx.log(`commit in ${req.body.project}: ${msg.split('\n')[0]}`)
    return { ok: true, out }
  }))
  r.post('/pull', wrap(async (req, res) => { if (!local(req, res)) return; return { ok: true, out: await git(dir(req), ['pull', '--ff-only'], 180000) } }))
  r.post('/push', wrap(async (req, res) => { if (!local(req, res)) return; return { ok: true, out: await git(dir(req), ['push'], 180000) } }))
  r.post('/discard', wrap(async (req, res) => {
    if (!local(req, res)) return
    const p = String(req.body.path ?? '')
    if (!p) throw new Error('No path')
    await git(dir(req), ['checkout', '--', p])
    return { ok: true }
  }))
}
