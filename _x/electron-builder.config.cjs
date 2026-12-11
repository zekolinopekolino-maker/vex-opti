/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.vexlabs.vexopti',
  productName: 'VEX OPTI',
  copyright: 'Copyright © 2026 VEX Labs',
  directories: {
    output: 'release',
    buildResources: 'build'
  },
  files: ['out/**/*', 'package.json', '!node_modules/**/*/{test,tests,__tests__,docs,example,examples}/**/*'],
  asar: true,
  asarUnpack: ['**/node_modules/better-sqlite3/**/*'],
  npmRebuild: true,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.ico',
    signingHashAlgorithms: ['sha256'],
    rfc3161TimeStampServer: 'http://timestamp.digicert.com',
    forceCodeSigning: false,
    verifyUpdateCodeSignature: true
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    installerIcon: 'build/icon.ico',
    uninstallerIcon: 'build/icon.ico',
    installerHeaderIcon: 'build/icon.ico',
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'VEX OPTI',
    deleteAppDataOnUninstall: false
  },
  publish: [
    {
      provider: 'generic',
      url: 'https://updates.vexopti.app/win',
      channel: 'latest'
    }
  ],
  generateUpdatesFilesForAllChannels: true
}
