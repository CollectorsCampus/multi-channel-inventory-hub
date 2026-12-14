import { normaliseHubUrl, settings, targets } from './hub.js';

const s = await settings();
const $ = (id) => document.getElementById(id);
$('hubUrl').value = s.hubUrl;
$('apiKey').value = s.apiKey;
$('autoSend').checked = s.autoSend;
$('accessClientId').value = s.accessClientId;
$('accessClientSecret').value = s.accessClientSecret;
if (s.accessClientId) $('access').open = true;

let draft = null;

async function connect({ interactive }) {
  $('status').className = 'muted';
  $('status').textContent = 'Connecting…';
  $('save').disabled = true;
  try {
    const hubUrl = normaliseHubUrl($('hubUrl').value);
    // The hub's address is yours to choose, so the permission to reach it is
    // asked for here rather than granted to every site at install.
    // A request needs a click, so reopening the page only checks.
    const origins = [`${hubUrl}/*`];
    const granted =
      (await chrome.permissions.contains({ origins })) ||
      (interactive && (await chrome.permissions.request({ origins })));
    if (!granted)
      throw new Error('The extension needs permission to reach your hub. Click Connect.');

    const apiKey = $('apiKey').value.trim();
    const accessClientId = $('accessClientId').value.trim();
    const accessClientSecret = $('accessClientSecret').value.trim();
    if (Boolean(accessClientId) !== Boolean(accessClientSecret)) {
      throw new Error('A Cloudflare Access service token needs both its client ID and its secret.');
    }
    const channels = await targets({ hubUrl, apiKey, accessClientId, accessClientSecret });
    if (channels.length === 0)
      throw new Error('The hub has no enabled channel that takes a TCGPlayer export.');

    const select = $('channel');
    select.replaceChildren(
      ...channels.map((c) => {
        const option = document.createElement('option');
        option.value = c.id;
        option.textContent = `${c.displayName} (${c.connectorKey})`;
        option.selected = c.id === s.channelId;
        return option;
      }),
    );
    select.disabled = false;
    draft = { hubUrl, apiKey, accessClientId, accessClientSecret, channels };
    $('save').disabled = false;
    $('status').className = 'ok';
    $('status').textContent = 'Connected. Pick the channel and save.';
  } catch (error) {
    $('status').className = 'error';
    $('status').textContent = error.message;
  }
}

$('connect').onclick = () => void connect({ interactive: true });
$('save').onclick = async () => {
  if (!draft) return;
  const channel = draft.channels.find((c) => c.id === $('channel').value);
  await chrome.storage.local.set({
    hubUrl: draft.hubUrl,
    apiKey: draft.apiKey,
    accessClientId: draft.accessClientId,
    accessClientSecret: draft.accessClientSecret,
    channelId: channel.id,
    channelName: channel.displayName,
    autoSend: $('autoSend').checked,
  });
  $('saved').className = 'ok';
  $('saved').textContent = 'Saved.';
};
$('autoSend').onchange = async () => {
  // Takes effect at once; it needs no connection test.
  await chrome.storage.local.set({ autoSend: $('autoSend').checked });
};

if (s.hubUrl && s.apiKey) void connect({ interactive: false });
