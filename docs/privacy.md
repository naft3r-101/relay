[Relay](../README.md) / Data and privacy

# Data and privacy

Relay opens web services in a desktop window. Each service handles its own sign-in and stores data through the browser. Relay has no hosted account service or app analytics.

## What a PIN protects

A profile has its own sign-ins, workspaces and preferences. Workspaces within that profile share sign-ins. The first profile keeps the existing Relay storage. Additional profiles use separate browser partitions and settings folders.

- Relay stores a random salt and an scrypt hash for each PIN in `people.json`. The main process checks the PIN. Five incorrect attempts trigger a 30-second delay. Further incorrect attempts increase the wait up to 15 minutes.
- Locking removes the account views, clears the unread total and closes docked Chrome windows. Save drafts first. The lock screen displays profile names and portraits.
- A PIN gates the Relay interface. It does **not** encrypt local files, revoke existing sessions, lock external browsers or protect downloads. Someone using the same operating system account may be able to read or alter the profile. Use separate operating system accounts for stronger separation.
- Relay has no PIN recovery service. You can change your own PIN in **Settings → Sessions** with the current PIN.

On Windows, the installed app normally uses your Chrome profile for Gmail and YouTube. Enabling PINs gives each Relay profile a separate Chrome folder. On Mac, Gmail and YouTube open in external Chrome windows outside the Relay lock.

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

[Navigation rules](../src/policy.cjs) specify which hosts each tab can load. Relay sends external links to your browser after user interaction. Amazon Shopping stays on the US storefront. Gmail and YouTube run in Chrome.

The first microphone or camera request displays a native permission prompt. Relay stores an approval for that tab in `settings.json`. A denial lasts until the tab reloads. Resetting the login also resets the tab’s media permission.

The [packaged app configuration](../package.json) enables cookie encryption and archive integrity checks. It disables Node environment overrides and inspector flags. The installed app rejects remote debugging flags at startup. Cookie encryption does not cover all site data, such as WhatsApp’s IndexedDB storage.

## Local integration

When **Let Claude read and send** is enabled, Relay starts a local service on `127.0.0.1`. This option defaults to on without PINs. Enabling PIN protection stops the service and keeps it off while profiles are protected.

The service writes a new token to `claude-door.json` in the profile. It checks the token and the request host and rejects requests with an Origin header. Another program running as your operating system user could read the token and act on accessible tabs. Turn the integration off in **More options** or the tray menu when you don’t use it.

Read the [tool descriptions](guide.md#claude-integration) and the [implementation](../src/claude-door.cjs) before connecting a client. Check each service’s terms before using automation.
