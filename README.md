<p align="center">
  <img src="docs/images/relay.svg" width="100%" alt="Relay — Chats, mail, shopping and video in one window.">
</p>

<p align="center">
  <a href="https://github.com/naft3r-101/relay/releases/latest"><strong>Download for Windows</strong></a> &nbsp; · &nbsp;
  <a href="docs/guide.md">User guide</a> &nbsp; · &nbsp;
  <a href="docs/build.md">Build &amp; test</a> &nbsp; · &nbsp;
  <a href="docs/privacy.md">Data &amp; privacy</a>
</p>

**Relay** is a desktop app for Windows and macOS. Give personal and business WhatsApp their own tabs, switch to your inbox for work, and bring back your favorite streams when the day is done.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/apps-dark.png">
  <img src="docs/images/apps-light.png" width="100%" alt="Relay’s Apps settings with 14 tabs grouped under Communication, Work, Mail, Shopping and Entertainment.">
</picture>

## Make it yours

- **Workspaces** remember your tabs, their order, the last app you used and which alerts you want. Switch between Default, Work, Personal and Entertainment without signing in again.
- **Modes** let you keep your saved alerts in **Normal**, pause Relay alerts in **Do Not Disturb**, or hide entertainment and quiet chats in **Focus**.
- **[AI access](docs/guide.md#ai-access)** lets ChatGPT desktop, Codex or Claude Code read selected tabs. Choose read-only access for summaries or approve individual sends in Full access mode.
- **[Memory saver](docs/guide.md#memory-saver)** starts Relay with one app. Open other tabs when you need them, or put background apps to sleep to free memory.
- **Themes** follow your system or a daily schedule. Pick from six illustrated scenes, from Sunrise to City Lights, and turn off motion whenever you like.

## Share a computer

Each person gets a profile with separate logins, settings and a four-digit PIN. In **Settings → Sessions**, set up the first profile to keep your current Relay accounts. Unlock it, then choose **Add person**.

<p align="center">
  <a href="docs/images/profiles.png"><img src="docs/images/profiles.png" width="49%" alt="Alex and Jamie on the lock screen with four PIN dots."></a>
  <a href="docs/images/sessions.png"><img src="docs/images/sessions.png" width="49%" alt="Dark mode Sessions settings with separate profiles and automatic locking."></a>
</p>

Click **Lock** in the title bar or press **Ctrl+Shift+L** on Windows or **⌘⇧L** on Mac to lock immediately. With one profile, start typing right away. With several profiles, choose your name to see the PIN dots. Relay checks the PIN on the fourth digit. It also locks after five minutes of computer inactivity by default. Change the timer in **Settings → Sessions** and [save a one-time recovery code](docs/guide.md#if-you-forget-your-pin) for each profile.

Locking closes app pages, so save drafts first. The PIN controls access inside Relay. [See what stays on your computer](docs/privacy.md).

## Quick start

**Windows x64** · [Download Relay Setup 2.16.0](https://github.com/naft3r-101/relay/releases/download/v2.16.0/Relay-Setup-2.16.0.exe) or see the [latest release](https://github.com/naft3r-101/relay/releases/latest). Quit Relay from the tray before upgrading from 2.8.0 or earlier. The installer is unsigned, so Windows may show an unknown publisher warning. Check the SHA-256 in the release notes.

The installed app shows **Update available** beside the workspaces when a newer version is ready. Click the version in the bottom right to check manually. You decide when to download and restart. [How updates work](docs/guide.md#updates)

### Try it from source

With Node.js 22.12 or later and npm installed, run these commands from the repository root to try Relay with offline sample pages and a fresh profile.

```sh
npm ci
npm run preview:people
```

To try the two sample profiles shown above, run `npm run preview:people -- --sample-people`. Choose **Alex** with `1234` or **Jamie** with `5678`. These profiles exist only in the preview.

| To use Relay | Run | Result |
| --- | --- | --- |
| From source | `npm start` | Live sites in a separate development profile |
| Windows x64 | `npm run dist` | Setup installer in `dist/` |
| macOS on Apple silicon | `npm run dist:mac` | Disk image in `dist/` |

Build on the target operating system. Chrome is required for Gmail, YouTube and Fandango, and for Reddit on Windows. With Chrome, Browser on Windows can sign in with Google. [Installation, sign-in and shortcuts](docs/guide.md) · [Build requirements and checks](docs/build.md)

## Supported apps

| Group | Apps |
| --- | --- |
| Communication | Personal WhatsApp, Messenger, Instagram, Telegram, Discord |
| Work | Business WhatsApp, LinkedIn |
| Mail | Gmail, Yahoo Mail, Outlook |
| Web | Amazon Shopping (US), Browser (any website) |
| Entertainment | YouTube, Twitch, Kick, Reddit, Fandango |

Relay is an independent Electron app. The services run their own websites and handle sign-in. See [data and privacy](docs/privacy.md) for local storage, permissions and AI access.
