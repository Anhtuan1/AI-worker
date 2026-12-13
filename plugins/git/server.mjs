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
  // History graph: `git log --graph` lines; commit lines carry hash, author, date, refs and subject
  r.get('/graph', wrap(async (req) => {
    const skip = Math.max(0, Number(req.query.skip) || 0)
    const all = req.query.all === '1'
    const q = String(req.query.q ?? '').trim().slice(0, 200)
    const fmt = '--pretty=format:\x1e%h\x1f%an\x1f%ar\x1f%D\x1f%s\x1f%ct'
    let out
    if (q) {
      // message OR author (git ANDs --grep with --author, so ask twice and merge); no graph while searching
      const ask = (f) => git(dir(req), ['log', '-i', '--fixed-strings', f, '-n', String(skip + 150), ...(all ? ['--all'] : []), fmt]).catch(() => '')
      const seen = new Map()
      for (const l of (await ask(`--grep=${q}`) + '\n' + await ask(`--author=${q}`)).split('\n')) if (l.startsWith('\x1e')) seen.set(l.split('\x1f')[0], l)
      out = [...seen.values()].sort((a, b) => Number(b.split('\x1f').pop()) - Number(a.split('\x1f').pop())).slice(skip, skip + 150).join('\n')
    } else {
      out = await git(dir(req), ['log', '--graph', '--date-order', '-n', '150', `--skip=${skip}`, ...(all ? ['--all'] : []), fmt]).catch(() => '')
    }
    const lines = out.split('\n').filter(Boolean).map((l) => {
      const i = l.indexOf('\x1e')
      if (i < 0) return { graph: l }
      const [hash, author, when, refs, subject] = l.slice(i + 1).split('\x1f')
      return { graph: l.slice(0, i), hash, author, when, refs: refs ? refs.split(', ') : [], subject }
    })
    return { lines, more: lines.filter((l) => l.hash).length >= 150 }
  }))
  // One commit: message and the files it changed (status A/M/D/R)
  r.get('/show', wrap(async (req) => {
    const hash = String(req.query.hash ?? '')
    if (!/^[0-9a-f]{4,40}$/i.test(hash)) throw new Error('Bad commit')
    const cwd = dir(req)
    const head = await git(cwd, ['show', '-s', '--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%B', hash])
    const [full, author, email, date, parents, ...msg] = head.split('\x1f')
    const names = await git(cwd, ['show', '--format=', '--name-status', '-M', '--first-parent', hash]).catch(() => '')
    const files = names.split('\n').filter(Boolean).map((l) => {
      const [st, a, b] = l.split('\t')
      return b ? { status: st[0], path: b, from: a } : { status: st[0], path: a }
    })
    return { hash: full, author, email, date, parents: parents.trim().split(' ').filter(Boolean), message: msg.join('\x1f').trim(), files }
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
