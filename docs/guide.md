[Relay](../README.md) / User guide

# Using Relay

[Sign in](#sign-in) · [Profiles](#sessions-and-pins) · [Workspaces](#workspaces) · [Appearance](#apps-and-appearance) · [Shortcuts](#keyboard-shortcuts) · [Claude](#claude-integration)

## Install

Build from the repository with the [build guide](build.md). The installer and disk image are generated locally.

- **Windows x64** — Run `Relay-Setup-2.8.0.exe` from `dist/`. The wizard installs Relay for your Windows user by default. Open it from the desktop shortcut or Start menu. The portable app shares the installed profile, so quit one before opening the other.
- **Apple silicon** — Open `Relay-2.8.0-mac-arm64.dmg` from `dist/` and drag Relay into Applications. The default build is unnotarized.
- **From source** — Run `npm ci` and `npm start` in the repository. This uses a separate development profile. You’ll sign in again even if you use the installed app.

## Sign in

Open a tab to connect its service. Use the gear to bring back any apps that are missing from your current workspace.

| App | First sign-in |
| --- | --- |
| Personal and Business WhatsApp | On your phone, open **Linked devices → Link a device**. Scan the Personal tab with WhatsApp and the Business tab with WhatsApp Business. |
| Messenger and Instagram | Use your Facebook or Instagram account. Messenger opens Facebook Messages. |
| LinkedIn | Use your LinkedIn email and password. Third-party sign-in buttons leave the tab. |
| Telegram | Scan the QR code from **Settings → Devices → Add Device** on your phone, or use your phone number. |
| Discord | Enter your email and password or scan the QR code with Discord on your phone. |
| Gmail and YouTube | Install Chrome. On Windows, Relay docks Chrome inside its window. On Mac, these apps open in separate Chrome windows. |
| Yahoo Mail and Outlook | Use your Yahoo email and password or your personal or Microsoft 365 Outlook account. |
| Amazon Shopping | Sign in to Amazon.com. Use the footer arrows or **Alt+← / →** to move between pages. Other Amazon services open in your browser. |
| Twitch and Kick | Watch without signing in or enter the service’s own username and password. |

Gmail and YouTube normally use your existing Chrome sign-in in the installed Windows app. Once you enable PINs, each Relay profile gets its own Chrome folder. You may need to sign in again. Relay can’t reset these two Chrome logins. Gmail’s own notification settings apply.

## Sessions and PINs

Open **Settings → Sessions** to set up your name and a four-digit PIN. Relay checks your PIN as soon as you type the fourth digit. Your first profile keeps your existing Relay accounts. After unlocking, choose **Add person** for a separate set of logins, workspaces and settings. Use a different PIN for each person and keep a copy somewhere safe. Relay cannot recover a forgotten PIN.

Choose **Lock now**, click your name in the footer, or press **Ctrl+Shift+L** (**⌘⇧L** on Mac). Choose a profile and enter its PIN to unlock. The default timer is five minutes of computer inactivity. You can change that timer and whether minimizing or closing to the tray locks Relay. Startup, sleep and screen lock always require the PIN. Locking closes the app pages and stops playback, so save drafts first. Saved sign-ins remain in each profile.

Each profile can choose a delay from 30 seconds to 30 minutes, or **Never**. The timer measures inactivity across the computer. Minimize and tray locking are on by default. Use **Edit PIN** to change your own PIN. You can turn off PIN protection when there’s only one profile.

Each Windows profile in Relay uses a separate Chrome folder for Gmail and YouTube while PINs are on. You may need to sign in again. Relay pauses the Claude integration while PINs are enabled. Windows accounts, external browsers and downloaded files are outside the Relay lock. Use separate computer accounts if you need protection from someone who can read or modify local files.

## Workspaces

Choose **Default**, **Work**, **Personal** or **Entertainment** in the title bar. **Default** keeps your existing setup. Work starts with Business WhatsApp, LinkedIn and the three mail apps, Personal with the five communication apps, and Entertainment with the three video apps. Each workspace remembers its own apps, order, grouping, last tab, theme and desktop alerts. Relay opens on the last workspace you used.

Select a workspace and use the gear to change **Apps**, **Themes** or **Notifications**. You can switch workspaces while Settings is open. Turn **Allow notifications** off to silence a workspace without changing individual app switches. Entertainment starts with alerts off. Muted apps still show unread counts. Only apps on the current bar contribute to the total.

Workspaces share the same accounts. Switching hides and silences other apps without reloading them or clearing drafts. A hidden Twitch or Kick stream can keep playing silently; YouTube closes, because Relay can't mute Chrome, and opens again when you come back to it. Signing out or resetting a login affects that account in every workspace.

## Apps and appearance

Open the **Settings** gear at the end of the bar and choose **Apps** to add or remove apps. You can also use **More options → Add or remove apps…** or right-click a tab to remove it. Removing an app from Default stops it until you restore it or use it in another workspace. Removing an app from another workspace hides and silences it. Both keep your login. **Reset login** in **More options** signs one out. At least one app that shows in the window stays.

New profiles start with **Group by category** on. **Communication** includes Personal WhatsApp, Messenger, Instagram, Telegram and Discord. **Work** includes Business WhatsApp and LinkedIn. **Mail** includes Gmail, Yahoo Mail and Outlook. **Shopping** includes Amazon. **Entertainment** includes YouTube, Twitch and Kick. Thin lines separate groups on the bar. **Settings → Apps** shows the category names, even for groups with no apps on the bar.

Click **Focus** on the toolbar to hide and mute Entertainment (YouTube closes) and silence desktop notifications from Communication and Entertainment. Work and Mail alerts follow your usual settings. Unread counts keep updating, even with grouping off. If your current tab disappears, Relay shows a Work app first, then another visible app if needed. If you only have Entertainment enabled, you can choose apps or exit Focus from the empty view.

Focus stays on as you switch workspaces. Click **Exit Focus** to return to the current workspace’s full bar. Relay restores the hidden tab unless you chose another tab. Any changes to your app list or order stay in place. Silenced alerts stay quiet after you exit. Locking or quitting Relay ends Focus.

If your saved order mixes categories, Relay keeps it. Turn on **Group by category** to see related apps together, then turn it off to go back to your arrangement. Drag tabs within a group to reorder them. Moving a tab across categories switches the bar to custom order. From the keyboard, focus a tab and press **Ctrl+Shift+← / →**, or use **More options → Move tab left / right** for the open tab. Relay saves the order, and **Ctrl+1** to **Ctrl+9** follow it.

### Themes

![Six illustrated scenes, three classic themes and the daily schedule in Relay.](images/themes.png)

Open **Settings → Themes** or **More options → Themes…**. **System** follows your computer's appearance by default. **Light** and **Dark** hold that mode. These three classic themes tint the frame to match the open app.

For an illustrated frame, choose **Aurora**, **City Lights** or **Orbit** for dark mode, or **Sunrise**, **High Tide** or **Blossom** for light mode. Hover over a scene to preview the animation. Turn off **Play animations** to keep the artwork still and switch tabs and Settings pages instantly. Your computer's reduced motion setting also stops the animations. Relay saves your choices automatically. Press **Done** or **Esc** to return to your app.

**Daily schedule** is off by default. When enabled, it applies to every workspace. Choose three different local start times and a theme for each, then turn it on. The initial schedule is Sunrise at 6 AM, High Tide at noon and Aurora at 7 PM. Each theme lasts until the next start, including across midnight. Relay checks the clock at startup and on wake. You can still choose a manual theme from the gallery while the schedule runs. Turning the schedule off restores each workspace’s manual theme and keeps your times for later.

**Chats and sites** applies across workspaces. It defaults to **Follow Relay**, which uses the active frame's light or dark mode. Choose **Light** or **Dark** to keep the same preference across frame changes, or **System** to follow your computer. For a bright frame with dark chats, choose **High Tide** and set **Chats and sites** to **Dark**. This changes the color preference sites receive. Sites with their own explicit theme keep it, and some sites ignore the preference or read it only on reload. Electron's native menus can also follow the site preference.

## Keyboard shortcuts

| Action | Windows | Mac |
| --- | --- | --- |
| Lock Relay with PINs enabled | Ctrl+Shift+L | ⌘⇧L |
| Select one of the first nine tabs | Ctrl+1 through Ctrl+9 | ⌘1 through ⌘9 |
| Next or previous tab | Ctrl+Tab or Ctrl+Shift+Tab | Ctrl+Tab or Ctrl+Shift+Tab |
| Reload the current tab | Ctrl+R | ⌘R |
| Zoom in, out or reset | Ctrl+Plus, Ctrl+Minus, Ctrl+0 | ⌘+, ⌘−, ⌘0 |
| Close Settings | Esc | Esc |

## Alerts and background activity

An unread badge normally follows the site’s title. Telegram provides its own badge count. Outlook uses a dot for new mail. When a site doesn’t send a desktop alert, Relay can use its unread count to notify you. Your system’s notification settings still apply.

**Windows** keeps Relay in the system tray after you close the window. Click its icon to reopen it, or right-click and choose **Quit Relay**. To stop launching in the tray at sign-in, turn off **Start with Windows** in the tray menu or **More options**.

**Mac** uses the Dock for the unread count and tab menu. Click the icon to reopen Relay, or press **⌘Q** to quit. Change **Open at login** in **More options**.

The lock screen closes account pages and clears the unread count. Other programs and notifications already delivered to the operating system are outside Relay’s control.

Downloads use a normal Save dialog. Links open in your default browser.

### Calls, microphone and camera

The first time a tab requests the microphone or camera, Relay brings up the window and asks for permission. **Allow** is saved for that tab across restarts. **Don’t allow** lasts until you reload the tab. **Reset login** forgets the tab’s answer.

## Claude integration

Relay includes a local bridge for the [MCP server](../mcp/server.mjs). **Let Claude read and send** defaults to on when PINs are off. You can turn it off in **More options** or the tray menu. Enabling PINs pauses this integration for everyone.

To connect Claude Code, run this from the repository root in PowerShell.

```powershell
claude mcp add -s user relay -- node (Resolve-Path -LiteralPath './mcp/server.mjs').Path
```

| Tool | What it does |
| --- | --- |
| `list_tabs` | Lists available tabs and unread counts. |
| `read_tab` | Reads visible page text or a WhatsApp chat list and open conversation. |
| `open_chat` | Opens a chat by name or an allowed link. This can mark messages as read. |
| `send_message` | Opens the requested chat, checks the composer and sends text. |

The bridge skips Amazon Shopping. Relay cannot read Chrome’s Gmail or YouTube pages. Yahoo Mail and Outlook support reading only. Sending stops if the target chat doesn’t match, the composer already contains a draft or the typed text differs from the request.

See [local access and permissions](privacy.md#local-integration) before connecting an assistant.
