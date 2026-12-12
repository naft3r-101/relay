[Relay](../README.md) / Build and test

# Build and test

Use **Node.js 22.12 or later** and npm. Run commands from the repository root. Build the Windows targets on Windows and the Apple silicon targets on a Mac.

## Run locally

```sh
npm ci
npm start
```

The development build uses `~/.relay/profile-dev`. To explore the UI with sample content and no live sign-ins, run `npm run preview:people`. Add `-- --sample-people` to open the lock screen with two disposable profiles.

If Electron’s binary is missing after installation, run `node node_modules/electron/install.js` to fetch it and verify the checksum.

## Package

| Command | Output in `dist/` |
| --- | --- |
| `npm run dist` | Windows x64 setup wizard |
| `npm run dist:portable` | Standalone Windows executable |
| `npm run pack` | Unpacked Windows app |
| `npm run dist:mac` | Apple silicon disk image |
| `npm run pack:mac` | Unpacked Mac app |

The Windows installer defaults to the current user and leaves app data in place when uninstalled. On macOS, set `CSC_NAME` to your signing identity. The default Mac configuration disables notarization.

## Verify a change

Run `npm test` for the unit suite. The following tests launch Electron with temporary profiles and offline pages. Screenshots and reports go in the ignored `test-results/` directory.

| Command | Coverage |
| --- | --- |
| `npm run test:people` | Four-digit entry, separate profiles, locks, restart and session restoration |
| `npm run test:categories` | Grouping, drag order and the smallest window |
| `npm run test:workspaces` | App visibility, workspaces, preferences and switching |
| `npm run test:focus` | Muting and restoring tabs and alerts |
| `npm run test:themes` | Transitions, motion preferences, colors and schedules |
| `npm run test:amazon` | Store navigation, account isolation and toolbar layout |
| `npm run test:persistence` | Cookies, local storage and IndexedDB across normal exit, abrupt termination and simulated Windows shutdown |

The persistence test checks the browser’s storage APIs without manually flushing credentials. It cannot establish whether a service will keep a real login valid.

For live-site checks, `npm run test:smoke` exercises the app and `npm run test:chrome` exercises Chrome docking on Windows. The Chrome check opens real windows with a throwaway Chrome folder.

<details>
<summary>Optional verification with a linked account</summary>

`scripts/verify-linked-sessions.cjs` is separate from the automated suite. It inspects a real profile, so use it only with the account owner’s permission. Release builds disable the inspector this script needs.

With Relay closed, provide the absolute path to a compatible test build. The `snapshot`, `restart` and `finish` commands capture state, verify the restart and close the test session. The check expects both WhatsApp connections and chat lists to stay active for a full minute after restarting. The report includes state flags and storage entry counts. Check launching from the desktop shortcut separately.

</details>

## Artwork

- [App icon](../assets/icon.svg) and [small icon](../assets/icon-small.svg) — `node scripts/create-icon.cjs` renders PNG and ICO sizes using Microsoft Edge through Playwright. `scripts/create-mac-icon.cjs` builds the ICNS file.
- [Intro](../assets/relay-intro.webp) and [still image](../assets/relay-glass.webp) — `scripts/create-glass.cjs` uses the shader in `scripts/relay-glass.frag`.
- [Profile portraits](../assets/portraits.svg) — Four illustrations share one SVG so they work offline.

App marks use [Simple Icons](https://simpleicons.org/) (CC0), including earlier Yahoo and Outlook marks. LinkedIn and Telegram use [Font Awesome](https://fontawesome.com/) (CC BY 4.0). The Business WhatsApp icon adds a B to the WhatsApp ring.
