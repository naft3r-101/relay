'use strict';
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const results = path.resolve(__dirname,'../test-results');
let application, page, profile;
const errors = [];
async function start() {
  application = await _electron.launch({
    executablePath: require('electron'), colorScheme: null,
    args: [path.resolve(__dirname, 'fixtures/people-main.cjs'), '--hidden'],
    env: {...process.env, DUO_TEST_USER_DATA:profile}
  });
  await application.firstWindow();
  const shell = view => /\/(index|locked)\.html$/.test(view.url());
  page = application.windows().find(shell) || await application.waitForEvent('window', shell);
  await application.evaluate(({BrowserWindow})=>{
    const win = BrowserWindow.getAllWindows()[0];
    if(win.isVisible()) throw Error('Test should stay hidden');
    win.on('show',()=>{ throw Error('Test became visible'); });
    win.webContents.setBackgroundThrottling(false);
    win.webContents.beginFrameSubscription(()=>{});
    win.setSize(960,680);
  });
  page.setDefaultTimeout(11000);
  page.on('pageerror',error=>{ errors.push(error.message); console.error('page',error.message); });
  page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
}
const state = () => page.evaluate(()=>window.duo.getState());
const site = code => application.evaluate(({BrowserWindow},code)=>{
  const view = BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.getVisible() && v.webContents.getURL().startsWith('https://'));
  return view.webContents.executeJavaScript(code);
},code);
const ready = async () => {
  await page.waitForURL('**/index.html');
  await page.waitForFunction(async()=> (await window.duo.getState()).accounts.some(a=>a.ready&&a.id==='personal'));
  await page.waitForSelector('#tab-personal[aria-selected=true]');
  await page.waitForSelector('#toolbar-lock');
};
const settings = async () => {
  await page.click('#edit');
  await page.click('#sessions-page');
  await page.waitForSelector('#sessions');
};
async function shot(file) {
  await page.mouse.move(2,2);
  await page.waitForTimeout(380);
  await page.screenshot({path:path.join(results,'people-'+file+'.png')});
}
async function locked() {
  await page.waitForURL('**/locked.html');
  await page.waitForSelector('#choices button');
  assert.deepEqual(await application.evaluate(({BrowserWindow})=>{
    const win = BrowserWindow.getAllWindows()[0];
    return [win.contentView.children.length,win.getTitle(),win.webContents.navigationHistory.canGoBack()];
  }),[0,'Relay · Locked',false]);
  assert.equal(await page.evaluate(()=>typeof window.duo),'undefined');
}
async function chooseProfile(name) {
  assert.ok(await page.isVisible('#choose-profile'));
  assert.equal(await page.innerText('#choose-profile'), 'Choose a profile');
  assert.equal(await page.locator('#choices button[aria-pressed=true]').count(), 0);
  assert.ok(await page.isHidden('#pin-dots'));
  assert.ok(await page.isHidden('#forgot-pin'));
  await page.click(`#choices button[aria-label="${name}"]`);
  assert.equal(await page.getAttribute('#choices [aria-pressed=true]', 'aria-label'), name);
  assert.equal(await page.inputValue('#unlock-pin'), '');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'unlock-pin');
}
async function unlock(pin) {
  await page.waitForSelector('#choices button[aria-pressed=true]');
  assert.ok(await page.isHidden('#choose-profile'));
  assert.ok(await page.isVisible('#pin-dots'));
  assert.ok(await page.isVisible('#forgot-pin'));
  assert.equal(await page.evaluate(()=>document.activeElement.id), 'unlock-pin');
  await page.keyboard.type(pin);
  await ready();
}
async function enter(name,pin,old,setupIdle) {
  assert.equal(await page.evaluate(()=>document.activeElement.id), 'person-name');
  await page.keyboard.type(name);
  await page.keyboard.press('Tab');
  if(old) {
    assert.equal(await page.evaluate(()=>document.activeElement.id), 'current-pin');
    await page.keyboard.type(old);
  }
  assert.equal(await page.evaluate(()=>document.activeElement.id), 'new-pin');
  await page.keyboard.type(pin);
  assert.equal(await page.evaluate(()=>document.activeElement.id), 'confirm-pin');
  await page.keyboard.type(pin);
  if(setupIdle) await page.selectOption('#setup-idle-seconds',setupIdle);
  await page.click('#save-profile');
}
(async()=>{
  profile = await fs.mkdtemp(path.join(os.tmpdir(),'relay-people-'));
  await fs.mkdir(results,{recursive:true});
  await fs.writeFile(path.join(profile,'settings.json'),JSON.stringify({theme:'light',notifications:false,claudeAccess:false}));
  await start();
  await ready();
  await site("localStorage.setItem('person','first')");
  await page.click('#toolbar-lock');
  await page.waitForSelector('#sessions #setup-idle-seconds');
  assert.equal(await page.inputValue('#setup-idle-seconds'),'300');
  await shot('setup');
  await enter('Alex','0123',undefined,'120');
  await locked();
  await shot('single');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'unlock-pin');
  await page.keyboard.press('0');
  assert.equal(await page.inputValue('#unlock-pin'), '0', 'one profile accepts the first digit without a click');
  await page.keyboard.press('Backspace');
  await page.mouse.click(80, 120); // The lock screen background can take focus on restore.
  await page.evaluate(() => document.getElementById('unlock-pin').blur());
  await page.keyboard.press('Control+2');
  assert.equal(await page.inputValue('#unlock-pin'), '');
  await page.keyboard.press('1');
  assert.equal(await page.inputValue('#unlock-pin'), '1', 'the first digit must reach the PIN after a background click');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Numpad1'); // Playwright maps the unshifted numpad key to End.
  assert.equal(await page.inputValue('#unlock-pin'), '11');
  await page.keyboard.type('x1');
  assert.equal(await page.inputValue('#unlock-pin'),'111');
  assert.equal(await page.locator('#pin-dots .filled').count(), 3);
  assert.ok(await page.isHidden('#unlock'));
  assert.ok(await page.isHidden('#legacy-pin'));
  await page.keyboard.type('1');
  await page.waitForSelector('#unlock-error:not(:empty)');
  assert.equal(await page.inputValue('#unlock-pin'), '');
  assert.equal(await page.locator('#pin-dots .filled').count(), 0);
  await page.keyboard.type('0123');
  await ready();
  console.log('PASS four digits unlock automatically, three digits wait, failed entries clear and refocus');
  assert.equal(await site("localStorage.getItem('person')"),'first');
  console.log('PASS first person keeps the original session, wrong PIN rejected, locked window has zero child views');
  assert.equal((await state()).sessions.idle,120);
  await page.click('#toolbar-lock');
  await locked();
  await unlock('0123');
  await settings();
  assert.equal(await page.inputValue('#idle-seconds'),'120');
  await page.click('#lock-now');
  await locked();
  await application.close();
  application = null;
  await start();
  await locked();
  await unlock('0123');
  console.log('PASS one profile accepts a PIN without a click on setup, relock and restart');
  console.log('PASS toolbar opens PIN setup, remembers the chosen timer and locks directly once protected, as does Lock now');
  await settings();
  await page.click('#add-person');
  await shot('add');
  await enter('Jamie','4321','0123');
  await page.waitForSelector('#people-list .person-row:nth-child(2)');
  await shot('settings');
  assert.ok(await page.locator('#settings').evaluate(s=>s.scrollHeight<=s.clientHeight && s.scrollWidth<=s.clientWidth));
  await page.click('#people-list .person-row:nth-child(2) button');
  await locked();
  await shot('locked');
  assert.equal(await page.getAttribute('#choices [aria-pressed=true]','aria-label'),'Jamie');
  await unlock('4321');
  assert.equal(await site("localStorage.getItem('person')"),null);
  await site("localStorage.setItem('person','second')");
  await page.evaluate(()=>window.duo.setTheme('dark'));
  await settings();
  assert.equal(await page.inputValue('#idle-seconds'),'300');
  await page.selectOption('#idle-seconds','30');
  await page.waitForFunction(async()=> (await window.duo.getState()).sessions.idle===30);
  await shot('dark');
  await application.evaluate(()=>{globalThis.testIdle=30;});
  await locked();
  await shot('locked-dark');
  await application.evaluate(()=>{globalThis.testIdle=0;});
  await page.keyboard.type('43');
  assert.equal(await page.inputValue('#unlock-pin'), '', 'typing before choosing a profile must be ignored');
  await chooseProfile('Jamie');
  await page.keyboard.type('43');
  await page.evaluate(() => {
    document.getElementById('unlock-pin').blur();
    window.dispatchEvent(new Event('focus'));
  });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'unlock-pin');
  assert.equal(await page.inputValue('#unlock-pin'), '43');
  await page.click('#choices button[aria-label=Alex]');
  assert.equal(await page.inputValue('#unlock-pin'), '');
  await unlock('0123');
  console.log('PASS shared locks hide PIN entry and recovery until selection, switching clears partial digits');
  assert.equal(await site("localStorage.getItem('person')"),'first');
  assert.equal((await state()).theme,'light');
  assert.equal((await state()).sessions.idle,120);
  console.log('PASS two independent profiles, storage, themes and inactivity choices');
  await settings();
  await page.uncheck('#minimize-lock');
  await page.waitForFunction(async()=> !(await window.duo.getState()).sessions.minimize);
  await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].emit('minimize'));
  assert.equal((await state()).settingsPage,'sessions');
  await page.check('#minimize-lock');
  await page.waitForFunction(async()=> (await window.duo.getState()).sessions.minimize);
  await application.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].emit('minimize'));
  await locked();
  await chooseProfile('Alex');
  await unlock('0123');
  await application.evaluate(({Menu})=>Menu.getApplicationMenu().items.find(i=>i.label==='File').submenu.items
    .find(item=>item.accelerator==='CmdOrCtrl+Shift+L').click());
  await locked();
  await chooseProfile('Alex');
  await unlock('0123');
  assert.equal(await application.evaluate(({BrowserWindow})=>{
    let handled = false;
    const view = BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.getVisible());
    view.webContents.emit('before-input-event', {preventDefault(){handled = true;}},
      {type:'keyDown',key:'L',shift:true,control:process.platform!=='darwin',meta:process.platform==='darwin'});
    return handled;
  }),true);
  await locked();
  await chooseProfile('Alex');
  await unlock('0123');
  console.log('PASS optional minimize lock, keyboard menu command and shortcut from inside a tab');
  await application.evaluate(({powerMonitor})=>powerMonitor.emit('lock-screen'));
  await locked();
  await application.close();
  application=null;
  await start();
  await locked();
  await chooseProfile('Jamie');
  await unlock('4321');
  assert.equal(await site("localStorage.getItem('person')"),'second');
  assert.equal((await state()).theme,'dark');
  assert.equal((await state()).sessions.idle,30);
  await application.evaluate(({powerMonitor})=>powerMonitor.emit('suspend'));
  await locked();
  await chooseProfile('Jamie');
  await unlock('4321');
  await page.click('#quick-lock');
  await locked();
  assert.deepEqual(errors,[]);
  console.log('PASS screen lock, sleep, quick lock, restart while locked and restored second person');
})().catch(error=>{console.error(error,errors);process.exitCode=1;}).finally(async()=>{
  if(application) await application.close();
  if(profile) await fs.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
});
