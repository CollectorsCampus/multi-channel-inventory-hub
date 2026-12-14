import { configured, hubPage, settings } from './hub.js';

const s = await settings();
const target = document.getElementById('target');
const last = document.getElementById('last');

if (!configured(s)) {
  target.textContent = 'Not set up yet. Open Options to connect it to your hub.';
  document.getElementById('send').disabled = true;
  document.getElementById('hub').disabled = !s.hubUrl;
} else {
  target.textContent =
    `Sends to “${s.channelName || 'your TCGPlayer channel'}” on ${new URL(s.hubUrl).host}` +
    (s.autoSend ? ', whenever you download a pricing export.' : '. Automatic sending is off.');
}

const { lastResult } = await chrome.storage.local.get('lastResult');
if (lastResult) {
  const when = new Date(lastResult.at).toLocaleString();
  if (lastResult.ok) {
    last.className = 'ok';
    last.textContent = `Sent ${lastResult.filename} (${lastResult.rows} listings) at ${when}. Compare it on the hub’s Channels page.`;
  } else {
    last.className = 'error';
    last.textContent = `${lastResult.filename ? `${lastResult.filename}: ` : ''}${lastResult.message} (${when})`;
  }
}
// The badge has been read; clear it.
await chrome.action.setBadgeText({ text: '' });

document.getElementById('send').onclick = () =>
  chrome.tabs.create({ url: chrome.runtime.getURL('send.html') });
document.getElementById('hub').onclick = () => chrome.tabs.create({ url: hubPage(s, '/channels') });
document.getElementById('options').onclick = () => chrome.runtime.openOptionsPage();
