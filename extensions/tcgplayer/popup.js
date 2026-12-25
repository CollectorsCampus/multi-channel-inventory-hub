import { configured, hubPage, settings } from './hub.js';
import { readPickupOrder } from './read-order.js';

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
    last.textContent = `Sent ${lastResult.filename} (${lastResult.summary ?? `${lastResult.rows} listings`}) at ${when}.`;
  } else {
    last.className = 'error';
    last.textContent = `${lastResult.filename ? `${lastResult.filename}: ` : ''}${lastResult.message} (${when})`;
  }
}
// The badge has been read; clear it.
await chrome.action.setBadgeText({ text: '' });

const openPickupPage = () => chrome.tabs.create({ url: chrome.runtime.getURL('pickup.html') });

// The tab's address is only readable for hosts the extension already has.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const onOrder = /^https:\/\/sellerportal\.tcgplayer\.com\/orders\/[A-Za-z0-9-]+/.test(
  tab?.url ?? '',
);
const pickupButton = document.getElementById('pickup');
pickupButton.hidden = !onOrder || !configured(s);
pickupButton.onclick = async () => {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: readPickupOrder,
  });
  if (result.error) {
    last.className = 'error';
    last.textContent = result.error;
    return;
  }
  const { paidByOrder = {} } = await chrome.storage.local.get('paidByOrder');
  await chrome.storage.local.set({
    pickupDraft: { ...result, paid: paidByOrder[result.orderNumber] },
  });
  await openPickupPage();
};
document.getElementById('pickups').disabled = !configured(s);
document.getElementById('pickups').onclick = openPickupPage;

document.getElementById('send').onclick = () =>
  chrome.tabs.create({ url: chrome.runtime.getURL('send.html') });
document.getElementById('hub').onclick = () => chrome.tabs.create({ url: hubPage(s, '/channels') });
document.getElementById('options').onclick = () => chrome.runtime.openOptionsPage();
