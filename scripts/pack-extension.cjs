/** Zips the browser extension (sideload / store-submission artifact). Contains only the extension/ source files. */
const fs = require('node:fs'); const path = require('node:path'); const AdmZip = require('adm-zip')
const dir = path.resolve('extension'); const version = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).version
const out = path.resolve('dist', `slint-extension-${version}.zip`); fs.mkdirSync('dist', { recursive: true })
const zip = new AdmZip()
const walk = (d, rel = '') => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); const r = rel ? `${rel}/${f}` : f
  if (fs.statSync(p).isDirectory()) walk(p, r); else if (!/\.(zip|md)$/i.test(f)) zip.addLocalFile(p, rel) } }
walk(dir); zip.writeZip(out); console.log('packed', out, `(${zip.getEntries().length} files)`)
