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

## Publish a Windows update

1. Set the new stable version in `package.json`, `package-lock.json` and `mcp/server.mjs`. Test the change, then run `npm run dist` on Windows. The command builds locally with publishing disabled.
2. Run `npm run verify:windows -- dist` to check the installer, its block map, the bundled MCP server and the public GitHub feed. For an offline test of the actual package, set `$env:RELAY_TEST_RELEASE_DIR = (Resolve-Path dist).Path` in PowerShell and run `node --test test/updates.test.cjs`. The test substitutes GitHub responses and intercepts the final installer launch.
3. Tag the tested public commit with a lowercase `v` followed by the version. Create a draft release in `naft3r-101/relay` and upload the matching `Relay-Setup-<version>.exe`, `Relay-Setup-<version>.exe.blockmap` and `latest.yml`. Keep the filenames unchanged.
4. Verify the three files and include the setup file’s SHA-256 and signing status in the release notes. Publish the draft as the latest stable release. The [Windows update client](../src/updates.cjs) checks the versioned installer name and verifies the cached file against the downloaded SHA-512 before restart.

## Verify a change

Run `npm test` for the unit suite. The following tests launch Electron with temporary profiles and offline pages. Screenshots and reports go in the ignored `test-results/` directory.

| Command | Coverage |
| --- | --- |
| `npm run test:ai` | Simulated client setup and sign-in, local MCP tools, app permissions, simulated sends, lock and profile isolation |
| `npm run test:people` | Immediate PIN entry, shared profile selection, toolbar lock, keyboard and pointer selection of idle timers, separate profiles and session restoration |
| `npm run test:recovery` | One-time recovery, resetting a PIN while locked, preserving sign-ins and confirming PIN removal |
| `npm run test:categories` | Grouping, drag order and the smallest window |
| `npm run test:workspaces` | App visibility, workspaces, preferences and switching |
| `npm run test:memory` | On-demand loading, releasing background pages, canceling sleep, and restoring storage and zoom |
| `npm run test:updates` | Update button layout, deferral, download and restart confirmations in an offline test window |
| `npm run test:prompts` | In-app linking help, login reset and simulated media permissions, including keyboard dismissal and native view visibility |
| `npm run test:focus` | Mode picker, keyboard input, Do Not Disturb, Focus and restoring tabs and alerts |
| `npm run test:themes` | Transitions, motion preferences, colors and schedules |
| `npm run test:amazon` | Store navigation, account isolation and toolbar layout |
| `npm run test:browser` | Browser address field and searches, links and new windows in the tab, reload in place, blocked camera and notifications, Ctrl+L, footer layout, and every `browser_` tool through the MCP server on a sample dashboard, and the history panel and last page across a restart, with the tab drawn by Relay as on a Mac |
| `npm run test:browser-chrome` | Windows only: Browser in Relay’s own Chrome: address field, arrows, history, an assistant, signing in while disconnected and a restart, with stand-in sites and Google sign-in on this computer. Opens a small window |
| `npm run test:reddit` | Windows only: Reddit in Relay’s own Chrome, used by an assistant while hidden and on screen, and signing in while disconnected, with a stand-in for Reddit and Google’s sign-in on this computer. Opens a small window |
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
