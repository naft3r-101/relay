[Relay](../README.md) / Data and privacy

# Data and privacy

Relay opens web services in a desktop window. Each service handles its own sign-in and stores data through the browser. Relay has no hosted account service or app analytics.

## What a PIN protects

A profile has its own sign-ins, workspaces and preferences. Workspaces within that profile share sign-ins. The first profile keeps the existing Relay storage. Additional profiles use separate browser partitions and settings folders.

- Relay stores a random salt and an scrypt hash for each PIN in `people.json`. The main process checks the PIN. Five incorrect attempts trigger a 30-second delay. Further incorrect attempts increase the wait up to 15 minutes.
- Locking removes the account views, clears the unread total and closes docked Chrome windows. Save drafts first. The lock screen displays profile names and portraits.
- A PIN gates the Relay interface. It does **not** encrypt local files, revoke existing sessions, lock external browsers or protect downloads. Someone using the same operating system account may be able to read or alter the profile. Use separate operating system accounts for stronger separation.
- Each profile can create a one-time recovery code under **Settings → Sessions** after entering its current PIN. Relay generates 128 random bits locally, displays the code once and saves only a profile-specific SHA-256 hash and retry information in `people.json`. Recovery attempts have their own delay. Relay sends no code to a recovery service.
- Anyone with your recovery code can choose a new PIN. Store it separately in a password manager. Using or replacing the code or changing the PIN cancels that code. If you forget your PIN without a saved code, there’s no reset. [Recovery steps](guide.md#if-you-forget-your-pin)

On Windows, the installed app normally uses your Chrome profile for Gmail, YouTube and Fandango, which Relay can’t read. Reddit and Browser each run in a separate Chrome of Relay’s own, kept in `chrome-reddit` and `chrome-browser` in your profile’s folder. Relay holds a private line into each, a pipe no other program can use. It joins Reddit’s page only when an assistant you allowed uses it, and Browser’s also to open the addresses you type and to show the address, title and arrows below the page. While that line is connected, Chrome tells the sites in it that a program controls it. Relay doesn’t hide that. It disconnects the line, when you agree, so you can sign in with Google or Apple. Enabling PINs gives each Relay profile a separate Chrome folder. On Mac, Gmail, YouTube and Fandango open in external Chrome windows outside the Relay lock.

## Storage locations

| Build | Profile root |
| --- | --- |
| Windows installer and portable executable | `%USERPROFILE%\.relay\profile` |
| Mac app | `~/Library/Application Support/WhatsApp Duo` |
| Development | `~/.relay/profile-dev` |

Moving a portable executable leaves the account data on the original computer. To clear an individual sign-in, log out on the site or use **More options → Reset login** where available. This affects the account in every workspace in that profile.

Relay asks Chromium to save cookies and browser storage on a timer, after activity such as cookie changes, on blur or minimize, and before a normal exit. Chromium manages IndexedDB transactions separately. An individual site can still expire a session.

<details>
<summary>Upgrading from WhatsApp Duo</summary>

The Windows app moves the old `%USERPROFILE%\.whatsapp-duo\profile` folder when WhatsApp Duo is closed. Older installations may instead use `%APPDATA%\WhatsApp Duo`. Relay stages a complete copy of that legacy profile, including Chromium’s encryption settings, before switching to it. It leaves the legacy files in place. Existing Relay profiles take precedence.

Windows can redirect AppData for packaged tools. See [AppData virtualization](https://learn.microsoft.com/en-us/windows/uwp/porting/desktop-to-uwp-behind-the-scenes). On macOS the app keeps the original WhatsApp Duo folder and Keychain name so upgrades retain logins.

</details>

## Web pages and permissions

Relay uses Electron [WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view) and [persistent partitions](https://www.electronjs.org/docs/latest/api/session#sessionfrompartitionpartition-options). The embedded pages run with sandboxing and context isolation enabled and Node.js integration disabled. Their preload handles notifications, badges and background passkey requests. It exposes no controls for switching profiles.

[Navigation rules](../src/policy.cjs) specify which hosts each tab can load. Relay sends external links to your browser after user interaction. Amazon Shopping stays on the US storefront. The Browser tab opens any http or https site, keeps its own cookies, and gives no site the camera, microphone, location or notifications. Its history (up to 2,000 page addresses and titles) and last page stay in `browser-history.json` in your profile’s folder on this computer, unencrypted like the rest of the profile. Each person has their own, assistants can’t read the list, and clearing it also forgets the last page. The Chrome it runs in on Windows keeps no history of its own. Gmail, YouTube, Fandango and, on Windows, Reddit and Browser run in Chrome.

The first microphone or camera request displays a native permission prompt. Relay stores an approval for that tab in `settings.json`. A denial lasts until the tab reloads. Resetting the login also resets the tab’s media permission.

On Windows, every screen sharing request opens Relay’s picker. Only the tab on screen can ask, and only while Relay’s window is open. Relay declines requests from background tabs, minimized windows and embedded frames. The page receives only the window or screen you choose, plus computer sound if you turn it on. Window previews stay in Relay’s own window, and Relay saves no answer.

The [packaged app configuration](../package.json) enables cookie encryption and archive integrity checks. It disables Node environment overrides and inspector flags. The installed app rejects remote debugging flags at startup. Cookie encryption does not cover all site data, such as WhatsApp’s IndexedDB storage.

## Windows update checks

The installed Windows app checks [Relay’s public GitHub Releases](https://github.com/naft3r-101/relay/releases) at startup and every six hours, including when running in the tray. When you return to Relay, it also checks if at least 15 minutes have passed since the last check and no update is pending. You can also check manually. GitHub receives normal network information such as the IP address. The updater stores a random identifier in `.updaterId` locally. Relay sends the same fixed staging header for everyone. Update requests do not include your chats, cookies from connected apps, PINs or AI connection tokens.

Relay downloads an installer only after approval. It stores the file in the local updater cache, checks its SHA-512 against the published metadata and asks again before restarting. Versions 2.9.0 through 2.16.0 are unsigned. The integrity check relies on the security of the public GitHub repository and the release files.

## Local integration

**Settings → AI access** controls a local service on `127.0.0.1`. It starts disabled on new installations and new PIN profiles. When upgrading an existing unprotected profile, the previous Claude setting carries over. This includes **Full access** for profiles using the old default. Review **Allowed apps** before connecting an assistant.

- **Off** stops the service. Locking Relay also stops it and cancels pending send approvals.
- **Read only** lets connected clients list allowed tabs, see unread counts and read loaded content, including background tabs and open conversations. It blocks opening conversations and sending messages.
- **Full access** also lets clients open conversations or links inside an allowed site. This can mark messages read. A separate Relay prompt asks you to review the recipient, app and text before each send. Cancel if you did not request it.
- **Browser** and **Reddit**, once ticked under **Allowed apps**, gives an assistant with Full access the whole tab, like a browser it drives: it opens the tab when it is closed, reads the page and takes screenshots, opens any website, and clicks, hovers, drags, scrolls, chooses options and presses keys with real mouse and keyboard input, without asking. Typing and form filling show the same Relay prompt first. Its clicks can submit forms or buy things on sites you are signed in to. If you sign in to Google in Browser, that includes Gmail, Drive and the rest of that Google account. It never sees what a password field holds and never types into one, and it cannot run scripts in the page or upload files. Read only limits it to reading, screenshots, scrolling and waiting.

The [connector](../mcp/server.mjs) runs locally. Your assistant may send tool results to its provider and retain them in conversation history. Turning access off cannot retract data already shared. Treat messages and page text as untrusted content. Relay never needs your AI provider’s API key.

**Connect** checks the existing `relay` entry in Claude Code’s user configuration or through Codex CLI. The installed client saves the local command and profile arguments across projects. ChatGPT desktop shares this connection with Codex on the same local host. Turning access off stops the service and leaves the registration in place.

For CLI connections, Relay checks the client’s sign-in status. Choosing **Sign in** starts the client’s own browser flow. Relay checks only the exit codes of the login and status commands. It does not receive the browser callback or store your assistant credentials.

All connected clients share one profile’s permissions. Relay checks the current profile and allowed tabs on each request. Unlocking a different PIN profile requires its own connection arguments. Relay rotates a local token on startup, unlock and permission changes. It stores this token in `claude-door.json` for unprotected profiles or `ai-door-<profile>.json` for PIN profiles. The service checks the token and request host and rejects web requests carrying an Origin header.

Other programs running as the same operating system user could read those files and request allowed data while the profile is unlocked. Use separate operating system accounts for stronger isolation. Never expose the service through a public URL or share token files. [Setup and tool descriptions](guide.md#ai-access) cover the available actions. Check each service’s terms before using automation.
