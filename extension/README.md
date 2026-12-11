# KinGuard Chrome extension (Manifest V3)

The extension is a wrapper around the same React app as the web
frontend: `extension/build.sh` builds the frontend and copies its
`dist/` into `extension/app/`, and the toolbar popup opens
`app/index.html`. The web app stays the hackathon submission frontend
(one command, `just -f frontend/Justfile dev`); the extension is the
same UI in the browser toolbar. Nothing in the web app changes for it.

## Load it

```sh
./build.sh
# chrome://extensions -> Developer mode -> Load unpacked -> extension/
```

`extension/app/` is generated (gitignored); run `build.sh` after any
frontend change. `manifest.json` is valid MV3 and was checked with
`python3 -m json.tool`; the popup HTML loads with relative asset
paths (verified by the build script).

## Honest limits (tested 2026-12-10)

- **Wallet connect inside the popup does not work yet.** Wallet
  extensions (Eternl, Nami) inject CIP-30 (`window.cardano`) into web
  pages, not into another extension's popup, so the popup's Connect
  button cannot see a wallet. Reads still work once the app is opened
  in a tab: the popup is the control room, signing happens in the tab.
- **No CIP-30 provider yet.** Other dApps cannot connect to KinGuard
  as a wallet (`window.cardano.kinguard`) — that needs key management
  inside the extension and is the next step after the hackathon, not
  part of this build. Nothing here pretends to be a provider.
- The extension was not loaded in a real Chrome in this session (no
  browser on the VM); it was validated by manifest/JSON checks and a
  successful frontend build. Load it in Chrome to try the popup.

## Popup size and layout

- Popup: 360 x 600 px, the same React app as the web frontend.
- Light theme is the default; the dark switch in the top bar persists in
  `localStorage`. Bottom tabs switch the four views (guardian / child /
  grandma / agent); the sidebar becomes section chips on narrow screens.
- Rebuild after any frontend change: `./build.sh` (or `--no-build` to reuse
  an existing `frontend/dist`). `extension/app/` is generated and gitignored.
