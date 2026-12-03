/** Embeds the Slint icon and version strings into Slint.exe without wine/rcedit (pure JS, works on any host). */
const fs = require('node:fs'); const path = require('node:path')
exports.default = async function afterPack(ctx) {
  if (ctx.electronPlatformName !== 'win32') return
  const ResEdit = await import('resedit')
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`)
  const nt = ResEdit.NtExecutable.from(fs.readFileSync(exe))
  const res = ResEdit.NtExecutableResource.from(nt)
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)
  const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(ctx.packager.projectDir, 'build/icon.ico')))
  const first = groups[0] ?? { id: 1, lang: 1033 }
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, first.id, first.lang, ico.icons.map(i => i.data))
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]
  if (vi) {
    const v = ctx.packager.appInfo.version
    vi.setStringValues({ lang: 1033, codepage: 1200 }, { ProductName: 'Slint', FileDescription: 'Slint wallet', CompanyName: 'Slint', LegalCopyright: 'Slint', OriginalFilename: 'Slint.exe', InternalName: 'Slint', ProductVersion: v, FileVersion: v })
    vi.outputToResourceEntries(res.entries)
  }
  res.outputResource(nt)
  fs.writeFileSync(exe, Buffer.from(nt.generate()))
  console.log(`  • embedded Slint icon + version info into ${path.basename(exe)}`)
}
