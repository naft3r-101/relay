'use strict';

const { findChrome } = require('./find-chrome.cjs');

// The Browser tab runs in a Chrome of Relay's own on Windows, so Google can sign in there. Without
// Chrome, and on a Mac, Relay draws its pages itself.
const BROWSER_IN_CHROME = process.platform === 'win32' && !!findChrome();

// `hosts` limits navigation and permissions. An entry starting with "." also
// allows that domain's subdomains (Meta logins move between www, web and m).
// browse: Back and Forward arrows in the status bar, for sites that open profiles, posts,
// products or streams in the tab itself (Messenger opens Facebook pages there).
const ACCOUNTS = Object.freeze([
  Object.freeze({ id: 'personal', label: 'Personal', title: 'Personal WhatsApp', kind: 'whatsapp', brand: '#25d366', url: 'https://web.whatsapp.com/', partition: 'persist:whatsapp-personal', hosts: Object.freeze(['web.whatsapp.com']) }),
  Object.freeze({ id: 'business', label: 'Business', title: 'Business WhatsApp', kind: 'whatsapp', brand: '#25d366', url: 'https://web.whatsapp.com/', partition: 'persist:whatsapp-business', hosts: Object.freeze(['web.whatsapp.com']) }),
  // messenger.com closed in April 2026; Messenger on the web now lives at facebook.com/messages.
  Object.freeze({ id: 'messenger', label: 'Messenger', title: 'Messenger', kind: 'meta', brand: '#a033ff', browse: true, countAlerts: true, url: 'https://www.facebook.com/messages/', partition: 'persist:messenger', hosts: Object.freeze(['.facebook.com', '.messenger.com']) }),
  Object.freeze({ id: 'instagram', label: 'Instagram', title: 'Instagram', kind: 'meta', brand: '#ff0069', browse: true, countAlerts: true, url: 'https://www.instagram.com/direct/inbox/', partition: 'persist:instagram', hosts: Object.freeze(['.instagram.com', '.facebook.com']) }),
  Object.freeze({ id: 'linkedin', label: 'LinkedIn', title: 'LinkedIn', kind: 'linkedin', brand: '#0a66c2', browse: true, countAlerts: true, url: 'https://www.linkedin.com/messaging/', partition: 'persist:linkedin', hosts: Object.freeze(['.linkedin.com']) }),
  // Telegram Web A's page title is the open chat's name, so its unread count comes from
  // navigator.setAppBadge instead (badgeUnread; see service-preload.cjs).
  Object.freeze({ id: 'telegram', label: 'Telegram', title: 'Telegram', kind: 'telegram', brand: '#2aabee', countAlerts: true, badgeUnread: true, url: 'https://web.telegram.org/a/', partition: 'persist:telegram', hosts: Object.freeze(['web.telegram.org']) }),
  Object.freeze({ id: 'discord', label: 'Discord', title: 'Discord', kind: 'discord', brand: '#5865f2', countAlerts: true, url: 'https://discord.com/channels/@me', partition: 'persist:discord', hosts: Object.freeze(['discord.com']) }),
  // external: opens in its own Chrome window, where the user is signed in (chrome-window.cjs).
  // docked: a Chrome window shown inside this one (chrome-dock.cjs); only Windows can do that.
  // driven: that Chrome is Relay's own, with its own sign-ins, so an assistant can use the site.
  // tools: assistants use the browser_ tools here.
  // Google refuses to sign anyone in inside an app ("This browser or app may not be secure").
  Object.freeze({ id: 'youtube', label: 'YouTube', title: 'YouTube', kind: 'youtube', brand: '#ff0033', docked: process.platform === 'win32', external: process.platform !== 'win32', browse: process.platform === 'win32', url: 'https://www.youtube.com/', partition: 'persist:youtube', hosts: Object.freeze(['.youtube.com']) }),
  // media: for watching and browsing, not chatting. These tabs load the first time they are opened (Twitch's and
  // Kick's front pages start playing a stream by themselves), a number in their title isn't unread
  // messages, and assistants can't send there.
  Object.freeze({ id: 'twitch', label: 'Twitch', title: 'Twitch', kind: 'stream', brand: '#9146ff', browse: true, media: true, lazy: true, url: 'https://www.twitch.tv/', partition: 'persist:twitch', hosts: Object.freeze(['.twitch.tv']) }),
  Object.freeze({ id: 'kick', label: 'Kick', title: 'Kick', kind: 'stream', brand: '#53fc19', browse: true, media: true, lazy: true, url: 'https://kick.com/', partition: 'persist:kick', hosts: Object.freeze(['.kick.com']) }),
  // People sign in to Reddit with Google, so on Windows it runs in Chrome like YouTube. On a Mac that
  // would take it out of this window, so there it stays a tab, for Reddit's own login. redd.it holds
  // Reddit's own pictures and videos. The tab's links to other sites go to the browser.
  Object.freeze({ id: 'reddit', label: 'Reddit', title: 'Reddit', kind: 'reddit', brand: '#ff4500', tools: true, docked: process.platform === 'win32', driven: process.platform === 'win32', browse: process.platform !== 'win32', media: true, lazy: process.platform !== 'win32', url: 'https://www.reddit.com/', partition: 'persist:reddit', hosts: Object.freeze(['.reddit.com', '.redd.it']) }),
  // Fandango has a sign-in of its own, by email. It runs in Chrome like YouTube, on the sign-in the
  // user has there, with the same footer arrows.
  Object.freeze({ id: 'fandango', label: 'Fandango', title: 'Fandango', kind: 'fandango', brand: '#ff7300', docked: process.platform === 'win32', external: process.platform !== 'win32', browse: process.platform === 'win32', url: 'https://www.fandango.com/', partition: 'persist:fandango', hosts: Object.freeze(['.fandango.com']) }),
  // Google's refusal covers Gmail too, so it opens in Chrome like YouTube.
  Object.freeze({ id: 'gmail', label: 'Gmail', title: 'Gmail', kind: 'gmail', brand: '#ea4335', docked: process.platform === 'win32', external: process.platform !== 'win32', url: 'https://mail.google.com/mail/', partition: 'persist:gmail', hosts: Object.freeze(['mail.google.com']) }),
  // mail: assistants can read these but not send.
  Object.freeze({ id: 'yahoo', label: 'Yahoo', title: 'Yahoo Mail', kind: 'yahoo', brand: '#5f01d1', mail: true, countAlerts: true, url: 'https://mail.yahoo.com/', partition: 'persist:yahoo', hosts: Object.freeze(['.mail.yahoo.com', 'login.yahoo.com', 'guce.yahoo.com', 'consent.yahoo.com']) }),
  // Outlook only flags new mail through the app badge, without a number (badgeDot). Signed out, it
  // leaves for Microsoft's marketing page (signedOut); the tab goes to the sign-in page (signIn)
  // instead. That address asks which account to use every time, so it can't be the tab's own. The
  // hosts are personal and Microsoft 365 Outlook, their sign-in pages, and their attachments.
  Object.freeze({ id: 'outlook', label: 'Outlook', title: 'Outlook', kind: 'outlook', brand: '#0078d4', mail: true, countAlerts: true, badgeUnread: true, badgeDot: true, url: 'https://outlook.live.com/mail/', signedOut: /^https:\/\/www\.microsoft\.com\/.*outlook/, signIn: 'https://outlook.live.com/mail/?prompt=select_account', partition: 'persist:outlook', hosts: Object.freeze(['outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft', 'login.live.com', 'account.live.com', 'login.microsoftonline.com', 'login.microsoft.com', 'attachment.outlook.live.net', 'attachments.office.net']) }),
  // The store gets a separate persistent session and only loads when opened.
  Object.freeze({ id: 'amazon', label: 'Amazon', title: 'Amazon Shopping', kind: 'shopping', brand: '#ff9900', browse: true, lazy: true, url: 'https://www.amazon.com/', partition: 'persist:amazon', hosts: Object.freeze(['amazon.com', 'www.amazon.com']) }),
  // anySite: a plain browser with an address field. It goes to any http or https site, so no site
  // in it gets the camera, microphone, screen or notifications.
  Object.freeze({ id: 'browser', label: 'Browser', title: 'Browser', kind: 'browser', brand: '#0d9488', docked: BROWSER_IN_CHROME, driven: BROWSER_IN_CHROME, browse: true, lazy: true, anySite: true, tools: true, url: 'https://www.google.com/', partition: 'persist:browser', hosts: Object.freeze([]) })
]);

// Meta's and Reddit's outbound-link redirectors belong in the user's browser, not inside a tab.
const LINK_SHIMS = new Set(['out.reddit.com', 'l.facebook.com', 'lm.facebook.com', 'l.instagram.com', 'l.messenger.com']);
// LinkedIn's are paths on its own site: the link redirect and the "leaving LinkedIn" page.
const LINKEDIN_SHIM = /^\/(?:redir\/redirect|safety\/go)(?:\/|$)/;
const isLinkedInShim = (url) => (url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com')) && LINKEDIN_SHIM.test(url.pathname);

// Programs on this computer, which the web and assistants have no business reaching.
const LOCAL = /^(?:(?:.+\.)?localhost\.?|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])$/;

function isAccountURL(account, value) {
  try {
    const url = new URL(value);
    if (account.anySite) return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !LOCAL.test(url.hostname);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || LINK_SHIMS.has(url.hostname) || isLinkedInShim(url)) return false;
    return account.hosts.some((host) => host.startsWith('.')
      ? url.hostname === host.slice(1) || url.hostname.endsWith(host)
      : url.hostname === host);
  } catch {
    return false;
  }
}

// What the Browser tab's address field opens: an address as typed (https:// when it has none),
// or a Google search for anything else.
function addressFor(text) {
  const typed = typeof text === 'string' ? text.trim() : '';
  if (!typed) return null;
  if (/^https?:\/\//i.test(typed)) return typed;
  if (/^[^\s/?#]+\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i.test(typed)) return `https://${typed}`;
  return `https://www.google.com/search?q=${encodeURIComponent(typed)}`;
}

// Signing in with Google or Apple happens in a window of theirs, which answers the site's.
function isSignInURL(value) {
  try { return ['accounts.google.com', 'appleid.apple.com'].includes(new URL(value).hostname); } catch { return false; }
}

// The page itself, not a stop on the way back to a site the user is already signed in to.
function isSignInPage(value) {
  return isSignInURL(value) && /signin|servicelogin|accountchooser|interactivelogin|\/oauth2?\/|\/auth\//i.test(new URL(value).pathname);
}

// Where the Browser tab opens again for the user to sign in, and where it goes once they have.
// Google's own sign-in can start over. One that a site asked for has to start on that site.
function signInPlan(value, site) {
  const { hostname, pathname, searchParams } = new URL(value);
  let next = '';
  try { next = new URL(searchParams.get('continue')); } catch { /* It says nothing about where it goes. */ }
  const forSite = hostname !== 'accounts.google.com' || /oauth|\/gsi\//i.test(pathname) || searchParams.has('client_id') || next.hostname === hostname;
  if (forSite) return { start: site, back: site };
  const back = /^https?:$/.test(next.protocol) ? next.href : site;
  return { start: `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(back)}`, back };
}

function isExternalURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol)
      && !url.username && !url.password;
  } catch {
    return false;
  }
}

// "(3) Messenger", and Yahoo Mail's "(1,234 unread) - name@yahoo.com - Yahoo Mail".
function unreadFromTitle(title) {
  const match = /^\((\d[\d,]*)(?: unread)?\)/.exec(title);
  return match ? Number(match[1].replaceAll(',', '')) : 0;
}

// Camera / microphone use still requires an explicit native permission prompt.
// Screen sharing (display-capture) shares nothing by itself: Relay's own picker asks what to share.
// An Allow would cover every site in the Browser tab, so it gets none of those.
function isAllowedPermission(permission, account) {
  const sensitive = account?.anySite ? [] : ['notifications', 'media', 'display-capture'];
  return [...sensitive, 'fullscreen', 'clipboard-sanitized-write', 'persistent-storage'].includes(permission);
}

module.exports = { ACCOUNTS, isAccountURL, isExternalURL, isSignInURL, isSignInPage, signInPlan, addressFor, unreadFromTitle, isAllowedPermission };
