/**
 * Build the Windows release set from Linux/macOS WITHOUT wine (and unchanged on a real Windows host).
 *   dist/Slint-Setup-<v>-x64.exe        full offline installer (what updates install)
 *   dist/Slint-<v>-win-x64.zip          no-installer zip
 *   dist/latest.yml (+ .blockmap)       update feed for the installer above
 *   dist/web/Slint-Web-Setup-<v>.exe    small downloader that fetches the app package from the release
 *   dist/web/Slint-<v>-x64.nsis.7z      the package the web installer downloads
 *
 * electron-builder normally runs the NSIS stub under wine just to emit the uninstaller. It already contains a
 * wine-free extractor (UninstallerReader, used on macOS Catalina). We route non-Windows hosts through it.
 * The two NSIS flavours are built in separate passes because both would otherwise write the same latest.yml.
 * The result is UNSIGNED. Set CSC_LINK / CSC_KEY_PASSWORD (a code-signing certificate) to sign on a Windows host.
 */
const path = require('node:path')
if (process.platform !== 'win32') {
  const mv = require(path.join(process.cwd(), 'node_modules/app-builder-lib/out/util/macosVersion'))
  mv.isMacOsCatalina = () => true
}
const { build, Platform, Arch } = require('electron-builder')
const publish = process.env.SLINT_PUBLISH === 'always' ? 'always' : 'never'
;(async () => {
  const main = await build({ targets: Platform.WINDOWS.createTarget(['nsis', 'zip'], Arch.x64), publish })
  const web = await build({ targets: Platform.WINDOWS.createTarget(['nsis-web'], Arch.x64), publish, config: { directories: { output: 'dist/web' } } })
  console.log('built:\n' + [...main, ...web].join('\n'))
})().catch(e => { console.error(e); process.exit(1) })
