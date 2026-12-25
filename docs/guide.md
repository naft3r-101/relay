[Relay](../README.md) / User guide

# Using Relay

[Sign in](#sign-in) · [Profiles](#sessions-and-pins) · [Workspaces](#workspaces) · [Appearance](#apps-and-appearance) · [Shortcuts](#keyboard-shortcuts) · [AI access](#ai-access)

## Install

- **Windows x64** — Download the `Relay-Setup-2.16.0.exe` installer from [GitHub Releases](https://github.com/naft3r-101/relay/releases/latest). Choose **Quit Relay** from the tray menu before upgrading an older installation. Run the installer and open Relay from the desktop shortcut or Start menu. The setup wizard installs for your current Windows user by default. Existing logins use the same Relay storage folder. The portable app shares that profile, so quit one before opening the other.
- **Apple silicon** — [Build the disk image](build.md) on a Mac. Open the resulting DMG and drag Relay into Applications. The default build is unnotarized.
- **From source** — Run `npm ci` and `npm start` in the repository. This uses a separate development profile. You’ll sign in again even if you use the installed app.

The Windows 2.16.0 installer is unsigned. Windows may display an unknown publisher warning. To check the download in PowerShell, open its folder and run `Get-FileHash .\Relay-Setup-2.16.0.exe -Algorithm SHA256`. Compare the result with the SHA-256 in the release notes. A checksum verifies file integrity. It does not authenticate the publisher.

## Updates

Windows versions earlier than **2.9.0** require a one-time manual upgrade with the latest installer. In **2.9.0** and **2.9.1**, the update notice appears in the bottom right. Starting with **2.9.2**, look for **Update available** beside the workspaces in the title bar.

The installed Windows app checks GitHub for a newer stable release at launch and every six hours. It also checks when you return to Relay if at least 15 minutes have passed since the last check and no update is pending. Click the version at the bottom right or **More options → Check for updates** to check manually.

When **Update available** appears, select it and approve the download. Continue using Relay while it downloads. When you’re ready, save any drafts, select **Restart to update** and confirm. The installer runs and Relay reopens. Choosing **Later** keeps the button visible so you can return to it. Quitting normally won’t install a pending update.

Starting with **2.9.4**, update confirmations appear inside Relay and follow your theme. Press **Esc** or choose **Later** to dismiss them. When upgrading from an earlier version, the existing Windows prompts guide you through that upgrade.

If a check fails, try again later or get the installer from [GitHub Releases](https://github.com/naft3r-101/relay/releases/latest). The portable Windows app, macOS disk image and development builds require manual updates.

## Sign in

Open **Linking help** in the toolbar and expand a topic for setup instructions. In Relay 2.9.4, camera and microphone requests, login resets and AI message confirmations appear inside the app. Check the account and details before approving. **Esc** dismisses the request. Locking Relay cancels pending confirmations.

Open a tab to connect its service. Use the gear to bring back any apps that are missing from your current workspace.

| App | First sign-in |
| --- | --- |
| Personal and Business WhatsApp | On your phone, open **Linked devices → Link a device**. Scan the Personal tab with WhatsApp and the Business tab with WhatsApp Business. |
| Messenger and Instagram | Use your Facebook or Instagram account. Messenger opens Facebook Messages. The footer arrows take you back from a Facebook or Instagram page you opened. |
| LinkedIn | Use your LinkedIn email and password. Third-party sign-in buttons leave the tab. The footer arrows go back and forward. |
| Telegram | Scan the QR code from **Settings → Devices → Add Device** on your phone, or use your phone number. |
| Discord | Enter your email and password or scan the QR code with Discord on your phone. |
| Gmail, YouTube and Fandango | Install Chrome. On Windows, Relay docks Chrome inside its window, and the footer arrows go back and forward on YouTube and Fandango. On Mac, these apps open in separate Chrome windows. Sign in to Fandango with your Fandango email and password. |
| Yahoo Mail and Outlook | Use your Yahoo email and password or your personal or Microsoft 365 Outlook account. |
| Amazon Shopping | Sign in to Amazon.com. Use the footer arrows to move between pages. Other Amazon services open in your browser. |
| Browser | Type an address or a search in the footer’s address field (Ctrl+L, ⌘L on a Mac) and press Enter. Any website opens in the tab, links included. The footer arrows go back and forward. The tab reopens on the last page you had open. The clock button (Ctrl+H, ⌘Y on a Mac) shows your history beside the page: search it, open a page again, remove one or clear them all. Sites here can’t use the camera, microphone, location or notifications. On Windows with Chrome installed, Browser runs in a Chrome of Relay’s own, docked inside its window. It doesn’t share your everyday Chrome’s sign-ins: sign in to your sites there once. At a Google or Apple sign-in, Relay offers to reopen Browser disconnected from AI assistants, because they can refuse a connected one. Sign in, then select **Done signing in** below the page. On Mac, or without Chrome, Relay draws the pages itself, and Google and Apple sign-in don’t work there. |
| Twitch and Kick | Watch without signing in or enter the service’s own username and password. The footer arrows go back and forward between streams. |
| Reddit | Browse without signing in. On Windows, install Chrome: Reddit runs in a Chrome of Relay’s own, docked inside its window, so an assistant can use it. It doesn’t share your everyday Chrome’s sign-ins: sign in there once. When you choose **Continue with Google** or **Continue with Apple**, Relay offers to reopen Reddit disconnected from AI assistants, because they can refuse a connected one. Choose it again there and sign in. On Mac, Reddit is a tab with its own login: use your Reddit username or email and password, as Google and Apple sign-in don’t work there. |

Gmail, YouTube and Fandango normally use your existing Chrome sign-in in the installed Windows app. Reddit and Browser each have their own from the start. Once you enable PINs, each Relay profile gets its own Chrome folder. You may need to sign in again. Relay can’t reset these Chrome logins. Gmail’s own notification settings apply.

## Sessions and PINs

Click **Set PIN** in the title bar or open **Settings → Sessions**. Enter your name, choose a four-digit PIN and set the auto-lock timer. When you set or change a PIN, Relay moves to the next PIN field after four digits. Your first profile keeps your existing Relay accounts. After unlocking, choose **Add person** for a separate set of logins, workspaces and settings. Each person should choose a different PIN and set up their own recovery code.

Click **Lock** in the title bar, choose **Lock now** in Sessions, click your name in the footer, or press **Ctrl+Shift+L** (**⌘⇧L** on Mac). The default timer is five minutes of computer inactivity. You can change that timer and whether minimizing or closing to the tray locks Relay. Startup, sleep and screen lock always require the PIN. Locking closes the app pages and stops playback, so save drafts first. Saved sign-ins remain in each profile.

With one profile, **Type your PIN** appears immediately. Start typing without clicking. With multiple profiles, choose your name to see the PIN dots and the **Forgot PIN?** button. The fourth digit submits automatically. Choosing **Switch** in Sessions takes you straight to that person’s PIN.

In **Settings → Sessions → Auto-lock when computer is idle**, each profile can choose a delay from 30 seconds to 30 minutes, or **Never**. A checkmark shows the saved delay. Use the arrow keys and **Enter** to choose a new delay, or press **Esc** to close the list without changing it. The timer measures inactivity across the computer. Minimize and tray locking are on by default. Use **Edit PIN** to change your own PIN. With one profile, choose **Turn off PIN**, type your current PIN and confirm with **Turn off PIN**. The fourth digit alone never turns off protection. Canceling clears the digits and leaves your PIN in place.

Each Windows profile in Relay uses a separate Chrome folder for Gmail, YouTube, Fandango, Reddit and Browser while PINs are on. You may need to sign in again. Each PIN profile starts with AI access off. Locking Relay disconnects assistants. Windows accounts, external browsers and downloaded files are outside the Relay lock. Use separate computer accounts if you need protection from someone who can read or modify local files.

### If you forget your PIN

1. **Before you need it**, open **Settings → Sessions → Create code** in your own profile. Type your current PIN and choose **Create code**. Save the one-time recovery code in a password manager. Relay shows it once. Anyone with the code can reset that profile’s PIN.
2. On the lock screen, select your profile and click **Forgot PIN?** Enter the saved code, then enter and confirm a new four-digit PIN. Click **Reset PIN**. Switching away from Relay or leaving the form idle for a minute clears an unfinished reset.
3. Enter the new PIN to unlock the same profile. Create a fresh code in Sessions. Resetting or changing the PIN cancels the old code. **Replace code** also cancels the previous code immediately.

If you lose both your PIN and your code, or never created a code, Relay cannot reset the PIN for you. Other profiles cannot reset it either.

## Workspaces

Choose **Default**, **Work**, **Personal** or **Entertainment** in the title bar. **Default** keeps your existing setup. Work starts with Business WhatsApp, LinkedIn and the three mail apps, Personal with the five communication apps, and Entertainment with the three video apps. Each workspace remembers its own apps, order, grouping, last tab, theme and desktop alerts. Relay opens on the last workspace you used.

Select a workspace and use the gear to change **Apps**, **Themes** or **Notifications**. You can switch workspaces while Settings is open. Turn **Allow notifications** off to silence a workspace without changing individual app switches. Entertainment starts with alerts off. Muted apps still show unread counts. Only apps on the current bar contribute to the total.

Workspaces share the same accounts. Switching hides and silences other apps without reloading them or clearing drafts. A hidden Twitch or Kick stream can keep playing silently; YouTube and Fandango close, because Relay can't mute Chrome, and open again when you come back to them. Signing out or resetting a login affects that account in every workspace.

## Apps and appearance

Open the **Settings** gear at the end of the bar and choose **Apps** to add or remove apps. You can also use **More options → Add or remove apps…** or right-click a tab to remove it. Removing an app from Default stops it until you restore it or use it in another workspace. Removing an app from another workspace hides and silences it. Both keep your login. **Reset login** in **More options** signs one out. At least one app that shows in the window stays.

New profiles start with **Group by category** on. **Communication** includes Personal WhatsApp, Messenger, Instagram, Telegram and Discord. **Work** includes Business WhatsApp and LinkedIn. **Mail** includes Gmail, Yahoo Mail and Outlook. **Web** includes Amazon and Browser. **Entertainment** includes YouTube, Twitch, Kick, Reddit and Fandango. Thin lines separate groups on the bar. **Settings → Apps** shows the category names, even for groups with no apps on the bar.

The toolbar shows your current mode. Open **Normal** beside Settings to choose a mode. Use the arrow keys and **Enter** to select, or **Esc** to cancel.

- **Normal** follows the active workspace’s saved alert settings.
- **Do Not Disturb** pauses desktop alerts from Relay. Tabs, playback and unread badges stay available. It does not control alerts from Chrome or other apps.
- **Focus** hides and mutes Entertainment (YouTube and Fandango close, and on Windows Reddit too) and pauses Communication and Entertainment alerts. Work and Mail follow your usual settings. If your current tab disappears, Relay shows a Work app first, then another visible app. If only Entertainment is enabled, choose apps or exit Focus from the empty view.

The mode stays in effect across workspaces. Choose **Normal** to return to your saved settings. Leaving Focus restores the hidden tab unless you chose another one. Relay keeps edits to your app list and order. Paused alerts do not replay. Locking or quitting resets the mode to Normal.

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
| Back or forward in Browser, Amazon, Reddit, Messenger, Instagram, LinkedIn, Twitch and Kick | Alt+← or Alt+→ | ⌘[ or ⌘] |
| Go to Browser’s address field | Ctrl+L | ⌘L |
| Show or hide Browser’s history | Ctrl+H | ⌘Y |
| Zoom in, out or reset | Ctrl+Plus, Ctrl+Minus, Ctrl+0 | ⌘+, ⌘−, ⌘0 |
| Close Settings | Esc | Esc |

When the open tab isn’t at its normal size, the status bar shows its zoom level, such as **120%**, with − and + buttons and **Reset to 100%**. Each tab keeps its own zoom. YouTube, Gmail, Fandango and, on Windows, Reddit zoom inside Chrome instead.

## Memory saver

Turn on **Settings → Apps → Memory saver** to start Relay with just the selected app. This setting applies across workspaces in your profile. Other tabs stay on the bar and load when you select them. Only loaded apps can update unread badges, send Relay alerts or respond to an assistant.

Turning it on leaves open pages alone. To free memory now, choose **Sleep other apps…** and review the list. Save drafts and finish calls first. **Put to sleep** closes those pages across workspaces and stops their playback. Relay keeps your sign-ins and leaves the selected app and Chrome windows open. Hover over a tab to see if it’s sleeping. Select it to load it again.

Turn Memory saver off to load the current workspace’s chat and mail apps automatically. Gmail, YouTube, Fandango and, on Windows, Reddit and Browser still use Chrome. Shopping, Browser and video tabs still load when selected.

## Alerts and background activity

An unread badge normally follows the site’s title. Telegram provides its own badge count. Outlook uses a dot for new mail. When a site doesn’t send a desktop alert, Relay can use its unread count to notify you. Your system’s notification settings still apply.

**Windows** keeps Relay in the system tray after you close the window. Click its icon to reopen it, or right-click and choose **Quit Relay**. To stop launching in the tray at sign-in, turn off **Start with Windows** in the tray menu or **More options**.

**Mac** uses the Dock for the unread count and tab menu. Click the icon to reopen Relay, or press **⌘Q** to quit. Change **Open at login** in **More options**.

The lock screen closes account pages and clears the unread count. Other programs and notifications already delivered to the operating system are outside Relay’s control.

Downloads use a normal Save dialog. Links open in your default browser.

### Calls, microphone and camera

The first time a tab requests the microphone or camera, Relay brings up the window and asks for permission. **Allow** is saved for that tab across restarts. **Don’t allow** lasts until you reload the tab. **Reset login** forgets the tab’s answer.

On Windows, sharing your screen in a call (in Discord, for example) opens Relay’s picker. Choose a window under **Applications** or a monitor under **Entire Screen**, then select **Share**. Turn on **Share computer sound** to include what your computer plays. **Cancel** or **Esc** shares nothing. Relay asks every time and lists every window except its own. Stop sharing from the call.

## AI access

ChatGPT desktop, Codex and Claude Code can use the same [local MCP server](../mcp/server.mjs). You can use any one of them. Install [Node.js](https://nodejs.org/) 22.12 or later on the computer running Relay and make sure the command `node` is available.

1. Open **Settings → AI access** and expand **Allowed apps**. Choose which apps to share. This selection applies across workspaces. An app must also appear on your current bar.
2. Choose **Read only** to list tabs and summarize what they currently show, including background tabs. Choose **Full access** to open chats or send messages. Relay asks for approval in its own window before each send.
3. Under **Connect an assistant**, choose **ChatGPT desktop**, **Codex CLI** or **Claude Code** and click **Connect**. Relay uses the installed client to save this profile’s local connection for your operating system account. It asks before replacing an older Relay connection. All clients connected to the profile share its permissions.
4. If Relay offers **Sign in to Claude Code** or **Sign in to Codex**, click it and finish in your browser. Your assistant handles the login. If you use ChatGPT desktop, sign in directly in the app.
5. Restart the assistant or its MCP server. Keep Relay unlocked and try asking “Which Relay tabs have unread messages?” Select the AI indicator at the bottom of Relay to change access or turn it **Off**.

### ChatGPT desktop

ChatGPT desktop and Codex share [MCP settings on the same local host](https://learn.chatgpt.com/docs/extend/mcp?surface=cli#connect-an-existing-mcp-server). Connect once for both. In ChatGPT, open **Settings → MCP servers** and restart `relay`. Type `/mcp` to check the connection.

If you don’t have Codex CLI, expand **Manual setup** in Relay. In ChatGPT desktop with local computer access, open **Settings → MCP servers → Add server**. Choose **STDIO**. Enter `relay` as the name and `node` as the command. Copy each argument from Relay into a separate argument field, in order, without adding quotes. Save and restart the server.

This setup needs a local client. ChatGPT in a browser can’t start Relay’s local process. Keep the connection private and never post the token file online.

### Codex CLI or Claude Code

**Connect** uses your installed CLI. [Claude Desktop’s local Code tab](https://code.claude.com/docs/en/desktop#mcp-servers-from-the-claude-desktop-chat-app) also reads the Claude Code user configuration. If you switch Relay profiles or move the app, click **Connect** again and check the replacement prompt. If a customized or unrelated `relay` entry needs review, check the existing settings before adding anything.

For **Manual setup**, copy the command and run it in PowerShell on Windows or Terminal on macOS. Restart your assistant. Older versions of Relay used bare `claude` and `codex` commands. If Windows PowerShell blocks an npm `.ps1` launcher, use `claude.cmd` or `codex.cmd` for that installation. You can leave the execution policy unchanged.

### Profiles and permissions

New profiles start with access **Off**. An upgrade from the previous unprotected version keeps the old Claude access level. If you enable PINs, the old connection stops. Unlock your profile, choose an access level and use the new arguments for that profile. Each person should use their own assistant account and operating system login on a shared computer.

| Tool | What it does |
| --- | --- |
| `list_tabs` | Lists available tabs and unread counts. |
| `read_tab` | Reads visible page text or a WhatsApp chat list and open conversation. |
| `open_chat` | Opens a chat by name or an allowed link. This can mark messages as read. |
| `send_message` | Opens the requested chat, checks the composer and sends text. |
| `browser_snapshot`, `browser_screenshot` | Read the Browser tab: its text (same-site frames included) with a numbered ref for everything that can be clicked or filled, or a picture of it. |
| `browser_click`, `browser_hover`, `browser_drag` | Act in the Browser tab with real mouse input, by ref, by text or label, or at a point on the screenshot. |
| `browser_type`, `browser_fill_form`, `browser_select`, `browser_press` | Type into a field, fill several fields with one approval, choose a dropdown option, or press a key. |
| `browser_scroll`, `browser_wait_for`, `browser_navigate` | Scroll, wait for text to show or go, and open an address or go back, forward or reload. |

Amazon Shopping supports reading and opening amazon.com links (a search or a product page) only: the bridge never clicks a button there, so it cannot add to cart or buy. In the Browser tab the `browser_` tools work like a browser an assistant drives. With Full access they open the tab themselves when it’s closed, behind the tab you’re on; with Read only you open it first. On Windows, Relay’s window has to be open, not in the tray, for Browser or Reddit to open. The same tools work in **Reddit** with `tab` set to `reddit`: there they stay on Reddit, `r/name` and search words also work as addresses, and an assistant votes, joins and posts as you. While Reddit is reopened for you to sign in, assistants can’t use it. It reconnects, on its front page, when an assistant with Full access next needs it, when you come back to the tab five minutes or more after leaving it, or when Relay restarts. Browser stays disconnected until you select **Done signing in**, type an address, or have been on another tab for five minutes. A long page comes in parts, with the links and buttons nearest the screen. In both, clicks, hovers and drags are real mouse input, so sites that ignore scripted clicks still respond. Typing and filling forms show the Relay prompt with the exact text first; clicks, dropdowns and keys don’t ask. Password fields show only that they are passwords, and the bridge never types into them. The tools don’t run the page’s scripts, upload files, answer a site’s own pop-up prompts or open more tabs. Relay cannot read the pages it shows in your own Chrome: Gmail and YouTube. Yahoo Mail and Outlook support reading only. Sending stops if the target chat doesn’t match, the composer already contains a draft or the typed text differs from the request.

See [local access and permissions](privacy.md#local-integration) before connecting an assistant.
