'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ACCOUNTS, isAccountURL, isExternalURL, isSignInURL, isSignInPage, signInPlan, addressFor, unreadFromTitle, isAllowedPermission } = require('../src/policy.cjs');

const byId = Object.fromEntries(ACCOUNTS.map((account) => [account.id, account]));

test('every tab uses its own persistent session', () => {
  assert.deepEqual(ACCOUNTS.map((account) => account.id), ['personal', 'business', 'messenger', 'instagram', 'linkedin', 'telegram', 'discord', 'youtube', 'twitch', 'kick', 'reddit', 'fandango', 'gmail', 'yahoo', 'outlook', 'amazon', 'browser']);
  assert.equal(new Set(ACCOUNTS.map((account) => account.partition)).size, ACCOUNTS.length);
  for (const account of ACCOUNTS) {
    assert.ok(account.partition.startsWith('persist:'));
    assert.ok(isAccountURL(account, account.url), `${account.id} opens its own start page`);
  }
});

test('Amazon Shopping loads on demand inside Relay and stays on the US storefront', () => {
  const store = byId.amazon;
  assert.ok(store.lazy && !store.media && !store.external);
  assert.equal(store.partition, 'persist:amazon');
  for (const url of ['https://www.amazon.com/ap/signin', 'https://amazon.com/dp/example']) {
    assert.ok(isAccountURL(store, url));
  }
  for (const url of ['https://amazon.com.example.org/', 'https://aws.amazon.com/', 'http://www.amazon.com/', 'https://example.org/']) {
    assert.equal(isAccountURL(store, url), false);
  }
});

test('Browser opens any web page in its own session, but no local files, scripts or credentials', () => {
  const browser = byId.browser;
  assert.ok(browser.lazy && browser.browse && browser.anySite && !browser.media && !browser.external);
  assert.equal(browser.partition, 'persist:browser');
  for (const url of ['https://example.org/', 'http://neverssl.com/', 'https://www.google.com/search?q=relay', 'https://l.facebook.com/l.php?u=x', 'https://example.org:8443/a']) assert.ok(isAccountURL(browser, url), url);
  for (const url of ['file:///C:/Windows', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'chrome://settings', 'mailto:a@example.org', 'https://user:pw@example.org/', 'not a url']) assert.equal(isAccountURL(browser, url), false, url);
  // Nor programs on this computer, Relay's own service among them.
  for (const url of ['http://localhost:3000/', 'http://app.localhost/', 'http://127.0.0.1:8080/', 'http://127.1/', 'http://2130706433/', 'http://0.0.0.0/', 'http://[::1]/', 'http://localhost./']) assert.equal(isAccountURL(browser, url), false, url);
  for (const url of ['https://localhost.example.org/', 'https://127.0.0.1.example.org/', 'http://192.168.1.1/']) assert.ok(isAccountURL(browser, url), url);
  // The other tabs keep their own hosts.
  assert.equal(isAccountURL(byId.amazon, 'https://example.org/'), false);
});

test('Browser runs in Chrome only on Windows with Chrome installed', () => {
  const { findChrome } = require('../src/find-chrome.cjs');
  assert.equal(byId.browser.driven, process.platform === 'win32' && !!findChrome());
  assert.equal(byId.browser.docked, byId.browser.driven);
});

test('Browser signs in to Google itself, and to a site’s Google button on that site', () => {
  for (const url of ['https://accounts.google.com/v3/signin/identifier?continue=x', 'https://accounts.google.com/ServiceLogin', 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1', 'https://appleid.apple.com/auth/authorize']) assert.ok(isSignInPage(url), url);
  for (const url of ['https://accounts.google.com/CheckCookie?continue=x', 'https://accounts.google.com/Logout', 'https://www.google.com/signin', 'about:blank']) assert.equal(isSignInPage(url), false, url);
  const login = (next) => ({ start: `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(next)}`, back: next });
  assert.deepEqual(signInPlan('https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2Fmail&flowName=x', 'https://www.google.com/'), login('https://mail.google.com/mail'));
  assert.deepEqual(signInPlan('https://accounts.google.com/ServiceLogin', 'https://www.google.com/'), login('https://www.google.com/'));
  assert.deepEqual(signInPlan('https://accounts.google.com/ServiceLogin?continue=javascript%3Aalert(1)', 'https://www.google.com/'), login('https://www.google.com/'));
  const site = { start: 'https://example.org/login', back: 'https://example.org/login' };
  for (const url of ['https://accounts.google.com/o/oauth2/v2/auth?client_id=1', 'https://accounts.google.com/gsi/select?client_id=1', 'https://accounts.google.com/v3/signin/identifier?client_id=1&continue=https%3A%2F%2Fx.example',
    'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Faccounts.google.com%2Fsignin%2Foauth%2Fconsent', 'https://appleid.apple.com/auth/authorize?client_id=1']) assert.deepEqual(signInPlan(url, 'https://example.org/login'), site, url);
});

test('the Browser address field opens what was typed or searches Google', () => {
  assert.equal(addressFor('  example.org '), 'https://example.org');
  assert.equal(addressFor('news.ycombinator.com/item?id=1'), 'https://news.ycombinator.com/item?id=1');
  assert.equal(addressFor('example.org:8080/x'), 'https://example.org:8080/x');
  assert.equal(addressFor('http://neverssl.com'), 'http://neverssl.com');
  assert.equal(addressFor('HTTPS://Example.org/A'), 'HTTPS://Example.org/A');
  assert.equal(addressFor('pizza near me'), 'https://www.google.com/search?q=pizza%20near%20me');
  assert.equal(addressFor('relay'), 'https://www.google.com/search?q=relay');
  assert.equal(addressFor('what is example.org'), 'https://www.google.com/search?q=what%20is%20example.org');
  assert.equal(addressFor('javascript:alert(1)'), 'https://www.google.com/search?q=javascript%3Aalert(1)');
  for (const empty of ['', '   ', null, 42]) assert.equal(addressFor(empty), null);
});

test('WhatsApp tabs are limited to the exact WhatsApp Web origin', () => {
  for (const id of ['personal', 'business']) {
    for (const url of ['https://web.whatsapp.com/', 'https://web.whatsapp.com/send?phone=123']) assert.ok(isAccountURL(byId[id], url));
    for (const url of ['https://web.whatsapp.com.evil.test/', 'http://web.whatsapp.com/', 'https://web.whatsapp.com:8443/', 'https://x.web.whatsapp.com/', 'https://evil.test/?web.whatsapp.com', 'https://www.facebook.com/', 'file:///C:/Windows', 'javascript:alert(1)', 'not a url']) assert.equal(isAccountURL(byId[id], url), false, url);
  }
});

test('Messenger and Instagram allow their own sites and Facebook login, nothing else', () => {
  for (const url of ['https://www.facebook.com/messages/t/123', 'https://web.facebook.com/login/', 'https://m.facebook.com/checkpoint/', 'https://facebook.com/', 'https://www.messenger.com/']) assert.ok(isAccountURL(byId.messenger, url), url);
  for (const url of ['https://www.instagram.com/direct/inbox/', 'https://instagram.com/accounts/login/', 'https://www.facebook.com/dialog/oauth']) assert.ok(isAccountURL(byId.instagram, url), url);
  for (const account of [byId.messenger, byId.instagram]) {
    for (const url of ['https://www.facebook.com.evil.test/', 'https://evilfacebook.com/', 'http://www.facebook.com/', 'https://www.facebook.com:8443/', 'https://user:pw@www.facebook.com/', 'https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.com', 'https://lm.facebook.com/l.php', 'https://l.instagram.com/?u=https%3A%2F%2Fexample.com', 'https://web.whatsapp.com/']) assert.equal(isAccountURL(account, url), false, `${account.id}: ${url}`);
  }
  assert.equal(isAccountURL(byId.messenger, 'https://www.instagram.com/'), false);
});

test('LinkedIn allows only linkedin.com and sends its outbound redirects to the browser', () => {
  for (const url of ['https://www.linkedin.com/messaging/thread/123/', 'https://www.linkedin.com/login', 'https://www.linkedin.com/checkpoint/lg/login-submit', 'https://linkedin.com/', 'https://www.linkedin.com/redirections/']) assert.ok(isAccountURL(byId.linkedin, url), url);
  for (const url of ['https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Fexample.com', 'https://www.linkedin.com/safety/go?url=https%3A%2F%2Fexample.com', 'https://linkedin.com/safety/go/?url=x', 'https://lnkd.in/abc', 'https://www.linkedin.com.evil.test/', 'https://evillinkedin.com/', 'http://www.linkedin.com/', 'https://www.linkedin.com:8443/', 'https://www.facebook.com/', 'https://web.whatsapp.com/']) assert.equal(isAccountURL(byId.linkedin, url), false, url);
  assert.equal(isAccountURL(byId.messenger, 'https://www.linkedin.com/'), false);
});

test('Telegram allows only web.telegram.org and counts unread from its app badge, not its title', () => {
  for (const url of ['https://web.telegram.org/a/', 'https://web.telegram.org/a/#123456', 'https://web.telegram.org/k/']) assert.ok(isAccountURL(byId.telegram, url), url);
  for (const url of ['https://t.me/telegram', 'https://telegram.org/', 'https://x.web.telegram.org/', 'https://web.telegram.org.evil.test/', 'http://web.telegram.org/a/', 'https://web.telegram.org:8443/a/', 'https://web.whatsapp.com/']) assert.equal(isAccountURL(byId.telegram, url), false, url);
  assert.deepEqual(ACCOUNTS.filter((account) => account.badgeUnread).map((account) => account.id), ['telegram', 'outlook']);
});

test('Discord allows only discord.com', () => {
  for (const url of ['https://discord.com/channels/@me', 'https://discord.com/channels/971845904002871346/1425267412831572079/1566866282886856886', 'https://discord.com/login']) assert.ok(isAccountURL(byId.discord, url), url);
  for (const url of ['https://discord.gg/invite', 'https://support.discord.com/hc', 'https://cdn.discordapp.com/x.png', 'https://discord.com.evil.test/', 'http://discord.com/app', 'https://discord.com:8443/app', 'https://web.telegram.org/a/']) assert.equal(isAccountURL(byId.discord, url), false, url);
});

test('YouTube, Reddit, Fandango and Gmail run in Chrome inside the window on Windows; on a Mac Reddit is a tab', () => {
  // Browser joins them when Chrome is installed: see its own test above.
  const others = ACCOUNTS.filter((account) => account.id !== 'browser');
  const [inside, outside] = process.platform === 'win32' ? [['youtube', 'reddit', 'fandango', 'gmail'], []] : [[], ['youtube', 'fandango', 'gmail']];
  // The footer arrows and loading on demand belong to pages Relay draws itself.
  assert.deepEqual([byId.reddit.browse, byId.reddit.lazy], Array(2).fill(process.platform !== 'win32'));
  // YouTube's and Fandango's arrows ask Chrome itself, so they have them where they are docked.
  assert.deepEqual(ACCOUNTS.filter((account) => account.docked && !account.driven && account.browse).map((account) => account.id), process.platform === 'win32' ? ['youtube', 'fandango'] : []);
  // Reddit's is Relay's own Chrome, which an assistant can use; the user's everyday one stays out of reach.
  assert.deepEqual(others.filter((account) => account.driven).map((account) => account.id), process.platform === 'win32' ? ['reddit'] : []);
  assert.deepEqual(ACCOUNTS.filter((account) => account.tools).map((account) => account.id), ['reddit', 'browser']);
  assert.deepEqual(['https://accounts.google.com/o/oauth2', 'https://appleid.apple.com/auth', 'https://accounts.google.com.evil.test/', 'nope'].map(isSignInURL), [true, true, false, false]);
  assert.deepEqual(others.filter((account) => account.docked).map((account) => account.id), inside);
  assert.deepEqual(ACCOUNTS.filter((account) => account.external).map((account) => account.id), outside);
  assert.deepEqual(ACCOUNTS.filter((account) => account.media).map((account) => account.id), ['twitch', 'kick', 'reddit']);
});

test('Twitch and Kick allow only their own sites', () => {
  for (const url of ['https://www.twitch.tv/directory', 'https://passport.twitch.tv/login', 'https://clips.twitch.tv/x']) assert.ok(isAccountURL(byId.twitch, url), url);
  for (const url of ['https://kick.com/browse', 'https://www.kick.com/']) assert.ok(isAccountURL(byId.kick, url), url);
  for (const account of [byId.twitch, byId.kick]) {
    for (const url of ['https://accounts.google.com/o/oauth2', 'https://www.twitch.tv.evil.test/', 'https://eviltwitch.tv/', 'https://evilkick.com/', 'http://www.twitch.tv/', 'http://kick.com/', 'https://www.youtube.com/']) assert.equal(isAccountURL(account, url), false, `${account.id}: ${url}`);
  }
});

test('Reddit allows its own sites and pictures, and sends links to other sites to the browser', () => {
  for (const url of ['https://www.reddit.com/r/Miami/', 'https://old.reddit.com/', 'https://accounts.reddit.com/login', 'https://i.redd.it/photo.jpg', 'https://redd.it/abc']) assert.ok(isAccountURL(byId.reddit, url), url);
  for (const url of ['https://out.reddit.com/t3_x?url=https%3A%2F%2Fexample.com', 'https://www.reddit.com.evil.test/', 'https://evilreddit.com/', 'http://www.reddit.com/', 'https://accounts.google.com/']) assert.equal(isAccountURL(byId.reddit, url), false, url);
});

test('Yahoo Mail and Outlook allow their own mail, sign-in and attachment sites, nothing else', () => {
  for (const url of ['https://mail.yahoo.com/n/inbox', 'https://apis.mail.yahoo.com/ws/v3/', 'https://login.yahoo.com/?.src=ym', 'https://guce.yahoo.com/consent']) assert.ok(isAccountURL(byId.yahoo, url), url);
  for (const url of ['https://outlook.live.com/mail/0/', 'https://outlook.cloud.microsoft/mail/', 'https://outlook.office.com/mail/', 'https://login.live.com/', 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', 'https://attachments.office.net/owa/x/service.svc/s/GetFileAttachment?id=1']) assert.ok(isAccountURL(byId.outlook, url), url);
  for (const url of ['https://www.yahoo.com/', 'https://finance.yahoo.com/', 'https://accounts.google.com/v3/signin/identifier', 'https://evilmail.yahoo.com/', 'https://mail.yahoo.com.evil.test/', 'http://mail.yahoo.com/', 'https://outlook.live.com/mail/']) assert.equal(isAccountURL(byId.yahoo, url), false, url);
  for (const url of ['https://www.microsoft.com/en-us/microsoft-365/outlook/', 'https://nam12.safelinks.protection.outlook.com/?url=x', 'https://onedrive.live.com/', 'https://outlook.live.com.evil.test/', 'http://outlook.live.com/mail/', 'https://mail.yahoo.com/']) assert.equal(isAccountURL(byId.outlook, url), false, url);
  assert.deepEqual(ACCOUNTS.filter((account) => account.mail).map((account) => account.id), ['yahoo', 'outlook']);
});

test('only Microsoft’s Outlook page counts as Outlook being signed out', () => {
  assert.ok(byId.outlook.signedOut.test('https://www.microsoft.com/en-us/microsoft-365/outlook/email-and-calendar-software-microsoft-outlook?deeplink=%2Fmail%2F'));
  for (const url of ['https://www.microsoft.com/en-us/windows', 'https://example.com/https://www.microsoft.com/outlook', 'https://outlook.live.com/mail/']) assert.equal(byId.outlook.signedOut.test(url), false, url);
  assert.ok(isAccountURL(byId.outlook, byId.outlook.signIn));
});

test('external links reject local files and arbitrary OS protocols', () => {
  for (const url of ['https://example.com', 'http://example.com', 'mailto:hello@example.com', 'tel:+15555555555']) assert.ok(isExternalURL(url));
  for (const url of ['file:///C:/private', 'javascript:alert(1)', 'ms-settings:privacy', 'data:text/html,hello', 'https://name:password@example.com', 'invalid']) assert.equal(isExternalURL(url), false, url);
});

test('unread titles parse real counts without confusing other numbers', () => {
  assert.equal(unreadFromTitle('(12) WhatsApp'), 12);
  assert.equal(unreadFromTitle('(1234) WhatsApp'), 1234);
  assert.equal(unreadFromTitle('(3) Messenger | Facebook'), 3);
  assert.equal(unreadFromTitle('(1,234 unread) - name@yahoo.com - Yahoo Mail'), 1234);
  assert.equal(unreadFromTitle('(50% off) Pizza'), 0);
  assert.equal(unreadFromTitle('WhatsApp'), 0);
  assert.equal(unreadFromTitle('WhatsApp (12)'), 0);
});

test('sites get only permissions needed for messaging', () => {
  assert.ok(isAllowedPermission('notifications'));
  assert.ok(isAllowedPermission('media'));
  assert.ok(isAllowedPermission('persistent-storage'));
  assert.equal(isAllowedPermission('geolocation'), false);
  assert.equal(isAllowedPermission('openExternal'), false);
  // Allowed only so Relay's screen picker can be asked; the picker decides what is shared.
  assert.ok(isAllowedPermission('display-capture'));
});

test('no site in the Browser tab gets the camera, microphone, screen or notifications', () => {
  for (const permission of ['notifications', 'media', 'display-capture', 'geolocation']) assert.equal(isAllowedPermission(permission, byId.browser), false, permission);
  for (const permission of ['fullscreen', 'clipboard-sanitized-write', 'persistent-storage']) assert.ok(isAllowedPermission(permission, byId.browser), permission);
  assert.ok(isAllowedPermission('media', byId.discord));
});
