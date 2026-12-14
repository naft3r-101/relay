'use strict';

// The Amazon tab with sample store pages: Back and Forward, its own session, and a bar that still fits.
// Then the same arrows on Instagram, which changes pages in place.
const { _electron } = require('playwright-core');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = path.resolve(__dirname, '..');
const errors = [];
(async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-amazon-'));
  await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({
    claudeAccess: false, activeId: 'amazon', theme: 'light', notifications: false, groupApps: true
  }));
  const app = await _electron.launch({ executablePath: require('electron'),
    args: [path.join(__dirname,'fixtures','amazon-main.cjs'), '--hidden'],
    env: { ...process.env, DUO_TEST_USER_DATA: profile }, colorScheme: null });
  try {
    await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win.isVisible()) throw Error('Expected a hidden test window');
      win.webContents.setBackgroundThrottling(false);
      win.webContents.beginFrameSubscription(()=>{});
    });
    const find = async suffix => app.windows().find(w=>w.url().endsWith(suffix)) ||
      await app.waitForEvent('window',w=>w.url().endsWith(suffix));
    const page = await find('/index.html');
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    await page.waitForSelector('#tab-amazon[aria-selected=true]');
    await page.waitForFunction(async () => (await window.duo.getState()).accounts.find(a=>a.id==='amazon').ready);
    const site = await find('https://www.amazon.com/');
    site.setDefaultTimeout(7000);
    assert.equal(await site.locator('article').count(),3);
    assert.equal(await site.locator('input,form').count(),0);
    assert.equal(await page.isDisabled('#site-back'),true);
    assert.equal(await page.isDisabled('#site-forward'),true);
    for (const w of [960,1100,1101,1151,1171,1180,1251,1361,1380]) {
      await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setSize(width, 680),w);
      await page.waitForFunction(w=>innerWidth===w,w);
      const fits=await page.evaluate(()=>{
        const box = selector=>document.querySelector(selector).getBoundingClientRect();
        return box('#menu').right < innerWidth && box('#edit').right < box('#focus-mode').left &&
          box('#tab-kick').right < box('#edit').left && box('#site-nav').right<box('#status-text').left &&
          box('#app-version').right<innerWidth && box('#app-version').top>=box('footer').top;
      });
      assert.ok(fits, 'Controls at '+w);
    }
    await app.evaluate(({ BrowserWindow })=>BrowserWindow.getAllWindows()[0].setSize(1180,760));
    await page.waitForTimeout(460);
    await page.screenshot({path:path.join(dir,'test-results','amazon-toolbar.png')});
    await site.click('.lamp a');
    await site.waitForSelector('[data-view=lamp]');
    await page.waitForSelector('#site-back:enabled');
    await site.evaluate(()=>{document.title='(3) Sample cart';sessionStorage.setItem('fixture','kept')});
    await page.click('#tab-personal');
    await page.waitForSelector('#site-nav',{state:'hidden'});
    await page.click('#tab-amazon');
    await page.waitForSelector('#site-back:enabled');
    assert.equal(await site.evaluate(()=>sessionStorage.getItem('fixture')),'kept');
    assert.equal(await page.isVisible('#unread-amazon'),false);
    await page.click('#site-back');
    await site.waitForSelector('[data-view=all]');
    await page.waitForSelector('#site-forward:enabled');
    await page.click('#site-forward');
    await site.waitForSelector('[data-view=lamp]');
    // Send native events so Electron's before-input-event handler receives the shortcut.
    const arrow = keyCode => app.evaluate(({ session,webContents }, keyCode)=>{
      const contents = webContents.getAllWebContents().find(c=>c.session===session.fromPartition('persist:amazon'));
      contents.sendInputEvent({type:'keyDown',keyCode,modifiers:['alt']});
      contents.sendInputEvent({type:'keyUp',keyCode,modifiers:['alt']});
    },keyCode);
    await arrow('Left');
    await site.waitForSelector('[data-view=all]');
    await page.waitForSelector('#site-forward:enabled');
    await arrow('Right');
    await site.waitForSelector('[data-view=lamp]');
    await site.click('aside a');
    await site.waitForSelector('[data-view=all]');
    await page.click('#edit');
    await page.waitForSelector('#category-Shopping');
    assert.equal(await page.isVisible('#site-nav'),false);
    assert.equal(await page.getAttribute('#app-amazon','aria-checked'),'true');
    await page.click('#done');
    await page.waitForSelector('#site-nav');
    // Instagram, like the other browsing tabs, moves between pages without loading a new one.
    await page.click('#tab-instagram');
    await page.waitForFunction(async () => (await window.duo.getState()).accounts.find(a=>a.id==='instagram').ready);
    const gram = await find('https://www.instagram.com/direct/inbox/');
    await page.waitForSelector('#site-nav');
    assert.equal(await page.isDisabled('#site-back'),true);
    await gram.evaluate(()=>history.pushState({},'','/some.profile/'));
    await page.waitForSelector('#site-back:enabled');
    await page.click('#site-back');
    await page.waitForFunction(()=>document.querySelector('#site-forward:enabled'));
    assert.equal(await gram.evaluate(()=>location.pathname),'/direct/inbox/');
    await page.click('#tab-discord');
    await page.waitForSelector('#site-nav',{state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log('PASS Amazon sample pages, tab isolation, no false unread badges, back/forward and Settings at nine widths, in-page back/forward on Instagram, none on Discord');
  } finally {
    await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
})().catch(error=>{ console.error(error,errors);process.exitCode=1; });
