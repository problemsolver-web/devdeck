# Signing the DevDeck Windows installer (1.0.0)

**Status: the installer in this repo is NOT signed.** Nothing in this
repository claims otherwise. Sign it before distributing, or users
will see Windows SmartScreen warnings — the same trust flaw the
competitor research flags in Mausbot's unsigned Windows installer.

## What you need

- A code-signing certificate. **EV (Extended Validation) is
  recommended** for SmartScreen reputation from day one; OV works but
  reputation builds up over time as more people install.
- A Windows machine (or Windows CI runner) with the Windows SDK
  installed (`signtool.exe` ships with it).

## Steps (exact)

```powershell
# 1. Build the installer (on Windows, Node.js 20+):
npm install
npm run dist
# Produces: dist\DevDeck-Setup-1.0.0.exe

# 2. Sign it (replace the paths and timestamp server):
signtool sign /f C:\path\to\cert.pfx /p <certificate-password> /tr http://timestamp.digicert.com /td sha256 /fd sha256 dist\DevDeck-Setup-1.0.0.exe

# 3. Verify the signature:
signtool verify /pa /v dist\DevDeck-Setup-1.0.0.exe

# 4. Record the SHA-256 for the winget manifest:
Get-FileHash -Algorithm SHA256 dist\DevDeck-Setup-1.0.0.exe
# Paste the hash into packaging/winget.yaml (InstallerSha256).
```

## Rules that are not negotiable

- **Never commit the `.pfx` or its password to the repo.** The
  `.gitignore` already excludes `*.pfx` and `*.p12` — check it before
  every commit. For CI releases, store the certificate as a GitHub
  Actions secret (see `.github/workflows/release.yml`).
- **Never sign an installer you did not build from a reviewed
  commit.** The signature is the user's only reason to trust the
  binary; signing an unreviewed build transfers that trust to
  whatever was in it.
- **Timestamp the signature** (`/tr ... /td sha256`). Without a
  timestamp, the signature stops being valid when the certificate
  expires.
- After signing, test the installer on a **clean Windows 10 and a
  clean Windows 11 machine** (fresh VM, no DevDeck, no Node.js) and
  confirm SmartScreen does not block it and the app launches.

## If you cannot sign yet

Ship from source instead: `git clone`, `npm install`, `npm start`.
That is honest — the user builds the code they can read. Do not
distribute an unsigned `.exe` as if it were a signed release, and do
not ask users to "click through SmartScreen" as a routine step.

## Linux builds skip signing (1.8.0)

`package.json` sets `build.win.signAndEditExecutable: false` and
`build.win.sign: null`. This is a Linux-build workaround, not a
change of signing policy. Status verified 2026-12-02 on this VM:

- `wine64` 9.0 IS installed (`sudo apt-get install -y
  --no-install-recommends wine64` + the `wine` wrapper package).
  The first install attempt stalled (only ~8 MB downloaded in
  ~13 min); after `apt-get update` it downloaded at ~1.4 MB/s and
  finished in ~2 min. No error — just a slow first mirror.
- `wine32` (32-bit support) can NOT be installed on this VM:
  `apt-get install wine32` fails with
  `pkgProblemResolver::Resolve generated breaks` — the VM's
  `libzstd1:amd64` is a custom `1.5.5+dfsg2-2build1.1+hatch2`
  build, and Multi-Arch requires the i386 package to have the
  exact same version, which does not exist in the archive. Do not
  force this — libzstd1 is linked by dpkg itself.
- Consequence: electron-builder's wine steps that run **32-bit**
  Windows exes all fail on this VM
  (`failed to load C:\windows\syswow64\ntdll.dll, error
  c0000135`). That blocks (a) `rcedit` (exe icon/version
  stamping — skipped by `signAndEditExecutable: false`) and
  (b) the NSIS uninstaller step, which runs the compiled
  installer exe under wine to generate the uninstaller — so
  **`npm run dist` (NSIS) cannot finish on this VM** and no
  `DevDeck-Setup-1.8.0.exe` installer exists from it.
- What DOES build here: the **portable** target
  (`npx electron-builder --win portable`), which uses the native
  Linux `makensis` and never runs an exe under wine. Verified
  2026-12-02: `dist/DevDeck-Setup-1.8.0.exe`, 74,539,865 bytes,
  SHA-256
  `8cd965b1eeee27ada74ffeb874e153fc3514610a6cc47892940b10bc307c198b`
  — a working portable app, but NOT the NSIS installer: it is
  unsigned, keeps Electron's default icon/version metadata, and
  does not install (no shortcuts, no uninstall entry). Do NOT use
  its hash in `packaging/winget.yaml` — the manifest describes
  the NSIS installer, which will have a different hash.
- The **published** installer is still signed: the decided plan is
  to sign via **SignPath Foundation** (free for open-source
  projects) after the repos go public. Build the release NSIS
  installer on Windows (or a machine with full 32-bit wine),
  remove the two workaround fields if signing there, sign it, and
  re-record the SHA-256 in `packaging/winget.yaml` from the
  signed binary — the hash in the manifest must always be the
  hash of the exact file users download.
