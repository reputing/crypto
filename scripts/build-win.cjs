/**
 * Build the Windows NSIS installer from Linux/macOS WITHOUT wine.
 * electron-builder normally runs the NSIS stub under wine just to emit the uninstaller. It already contains a
 * wine-free extractor (UninstallerReader, used on macOS Catalina). We route non-Windows hosts through it.
 * On a real Windows host this wrapper changes nothing.
 * The result is a cross-built, UNSIGNED installer: it has not been executed on Windows by this script.
 */
const path = require('node:path')
if (process.platform !== 'win32') {
  const mv = require(path.join(process.cwd(), 'node_modules/app-builder-lib/out/util/macosVersion'))
  mv.isMacOsCatalina = () => true
}
const { build, Platform, Arch } = require('electron-builder')
build({ targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), publish: 'never' })
  .then(files => { console.log('built:\n' + files.join('\n')) })
  .catch(e => { console.error(e); process.exit(1) })
