// Tiny app the browser runner launches. AI_WORKER_DEMO_BUG=1 shows the unfixed screen
// so a report can keep a before shot. The normal page is the fixed one.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const port = Number(process.env.PORT || 0)
let html = readFileSync(join(root, 'ui', 'index.html'), 'utf8')
if (process.env.AI_WORKER_DEMO_BUG === '1') {
  html = html.replace('<p id="out"></p>', '<p id="out">Could not save</p>')
}
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(html)
})
server.listen(port, '127.0.0.1')
