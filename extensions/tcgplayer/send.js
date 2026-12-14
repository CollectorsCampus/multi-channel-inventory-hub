import { configured, hubPage, record, sendFile, settings } from './hub.js';

const s = await settings();
const result = document.getElementById('result');
const drop = document.getElementById('drop');
const input = document.getElementById('file');

if (!configured(s)) {
  result.className = 'error';
  result.textContent = 'Not set up yet — open the extension’s options first.';
}

async function send(file) {
  result.className = 'muted';
  result.textContent = `Sending ${file.name}…`;
  try {
    const csv = await file.text();
    const sent = await sendFile(s, file.name, csv);
    await record({
      ok: true,
      filename: file.name,
      summary: sent.summary,
      channelName: s.channelName,
    });
    result.className = 'ok';
    result.textContent = `Sent: ${sent.summary}. `;
    const link = document.createElement('a');
    link.href = hubPage(s, sent.kind === 'pricing' ? '/channels' : '/activity');
    link.textContent = sent.kind === 'pricing' ? 'Compare it in the hub' : 'See it in the hub';
    link.target = '_blank';
    result.append(link);
  } catch (error) {
    await record({ ok: false, filename: file.name, message: error.message });
    result.className = 'error';
    result.textContent = error.message;
  }
}

document.getElementById('pick').onclick = () => input.click();
input.onchange = () => {
  const file = input.files?.[0];
  input.value = '';
  if (file) void send(file);
};
drop.ondragover = (event) => {
  event.preventDefault();
  drop.classList.add('over');
};
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (event) => {
  event.preventDefault();
  drop.classList.remove('over');
  const file = event.dataTransfer?.files?.[0];
  if (file) void send(file);
};
