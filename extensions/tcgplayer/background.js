import { TCGPLAYER_FILE, configured, record, sendFile, settings } from './hub.js';

/**
 * When a TCGPlayer pricing export or pull sheet finishes downloading, send it
 * to the hub.
 *
 * The extension never logs in to anything and never clicks anything: you
 * press Export From Live (or download a pull sheet) yourself, in your own signed-in tab, exactly as
 * before. This only notices the file arriving and hands it over, so the hub
 * can compare it without a second trip through a file picker.
 *
 * An extension cannot read a file from your Downloads folder. So the file is
 * read again from the address it was downloaded from, with your TCGPlayer
 * session. When that is impossible — the portal built the file in the page
 * itself, or the address only worked once — the popup offers to send the file
 * by picking it, and the badge says so.
 */

chrome.downloads.onChanged.addListener(async (delta) => {
  if (delta.state?.current !== 'complete') return;

  const [item] = await chrome.downloads.search({ id: delta.id });
  if (!item || !TCGPLAYER_FILE.test(item.filename)) return;

  const s = await settings();
  if (!s.autoSend) return;
  const filename = item.filename.split(/[\\/]/).pop();

  if (!configured(s)) {
    await record({
      ok: false,
      filename,
      message: 'Not set up yet — open the extension’s options.',
    });
    return;
  }

  let csv;
  try {
    csv = await reread(item);
  } catch (error) {
    await record({
      ok: false,
      pending: true,
      filename,
      message: `${error.message} Open the extension and send the file you just downloaded.`,
    });
    return;
  }

  try {
    const sent = await sendFile(s, filename, csv);
    await record({ ok: true, filename, summary: sent.summary, channelName: s.channelName });
  } catch (error) {
    await record({ ok: false, filename, message: error.message });
  }
});

async function reread(item) {
  const url = item.finalUrl || item.url;
  if (!/^https:\/\/([^/]+\.)?tcgplayer\.com\//i.test(url)) {
    throw new Error('TCGPlayer built this file inside the page, so it cannot be read again.');
  }
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) {
    throw new Error(`TCGPlayer answered ${response.status} when the file was read again.`);
  }
  return response.text();
}
