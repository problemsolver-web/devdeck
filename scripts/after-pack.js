// electron-builder afterPack hook: flip Electron fuses on the
// packaged binary (https://www.electronjs.org/docs/latest/tutorial/fuses).
// Conservative set that cannot break the app:
//  - runAsNode off: ELECTRON_RUN_AS_NODE cannot turn DevDeck into a
//    bare Node interpreter for other local processes.
//  - nodeOptions / nodeCliInspect off: NODE_OPTIONS and --inspect
//    cannot inject code into the packaged app.
//  - cookieEncryption on: cookies encrypted with OS storage.
// Embedded ASAR integrity + onlyLoadAppFromAsar are deliberately
// NOT enabled yet: they need a signed-build verification pass on
// Windows first (tracked with the auto-update issue).
const path = require('path');
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');

exports.default = async function afterPack(context) {
  const exeName = context.electronPlatformName === 'win32'
    ? context.packager.appInfo.productFilename + '.exe'
    : (context.packager.executableName || context.packager.appInfo.productFilename.toLowerCase());
  const exePath = path.join(context.appOutDir, exeName);
  await flipFuses(exePath, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin',
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true
  });
  console.log('DevDeck: Electron fuses flipped on', exeName);
};
