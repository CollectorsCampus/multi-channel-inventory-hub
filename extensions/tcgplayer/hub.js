/**
 * Talking to the hub. Shared by the background worker, the popup, the options
 * page and the send page, so there is one idea of what a request looks like.
 *
 * The hub's API key is a Bearer token; with one the hub skips the CSRF check,
 * because a key is not an ambient credential a browser could replay.
 */

/**
 * The two TCGPlayer files the hub takes, by download name:
 * `TCGplayer__MyPricing_<date>_<time>.csv` and `TCGplayer_PullSheet_<date>_<time>.csv`.
 * The name only decides whether to look; the header decides what the file is.
 */
export const TCGPLAYER_FILE = /(MyPricing|PullSheet)[^\\/]*\.csv$/i;

/** The header every pricing export starts with — checked before anything is sent. */
export const PRICING_HEADER = 'TCGplayer Id';

/** Columns only a pull sheet has. `Order Quantity` is what carries each order's sales. */
export const PULL_SHEET_HEADERS = ['SkuId', 'Order Quantity'];

export async function settings() {
  const stored = await chrome.storage.local.get([
    'hubUrl',
    'apiKey',
    'channelId',
    'channelName',
    'autoSend',
    'accessClientId',
    'accessClientSecret',
  ]);
  return {
    hubUrl: stored.hubUrl ?? '',
    apiKey: stored.apiKey ?? '',
    channelId: stored.channelId ?? '',
    channelName: stored.channelName ?? '',
    // On unless turned off: sending on download is the point of installing this.
    autoSend: stored.autoSend !== false,
    // A Cloudflare Access service token, for a hub behind Access. Both or neither.
    accessClientId: stored.accessClientId ?? '',
    accessClientSecret: stored.accessClientSecret ?? '',
  };
}

export function configured(s) {
  return Boolean(s.hubUrl && s.apiKey && s.channelId);
}

/** `https://hub.example.com/` → `https://hub.example.com`, refusing anything that is not http(s). */
export function normaliseHubUrl(raw) {
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('The hub address must start with https:// (or http:// on your own network).');
  }
  return url.origin;
}

async function hubFetch(s, path, init = {}) {
  let response;
  try {
    response = await fetch(`${s.hubUrl}/api${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${s.apiKey}`,
        // Access checks these before the request reaches the hub; the hub then
        // checks the API key. Two locks, each with its own key.
        ...(s.accessClientId && s.accessClientSecret
          ? {
              'CF-Access-Client-Id': s.accessClientId,
              'CF-Access-Client-Secret': s.accessClientSecret,
            }
          : {}),
      },
      // Access answers an unauthenticated request with a redirect to its login
      // page. Followed, that fails as an unexplained network error; stopped
      // here, it can be named.
      redirect: 'manual',
      credentials: 'omit',
    });
  } catch {
    throw new Error(`Could not reach the hub at ${s.hubUrl}.`);
  }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
    throw new Error(
      s.accessClientId
        ? 'Cloudflare Access refused the service token. Check its client ID and secret in the options, and that the hub’s Access application has a Service Auth policy for it.'
        : 'The hub sent the request to a login page — it is probably behind Cloudflare Access. Add a service token in the options.',
    );
  }
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // A proxy's HTML error page, most likely. Report the status instead.
  }
  if (!response.ok) {
    if (response.status === 401)
      throw new Error(
        'The hub refused the API key. Check it in the options, or create a new one in the hub’s Settings.',
      );
    if (response.status === 403)
      throw new Error('The API key cannot do this. Create an editor key in the hub’s Settings.');
    const message =
      body && typeof body.message === 'string'
        ? body.message
        : Array.isArray(body?.message)
          ? body.message.join(' ')
          : `The hub answered ${response.status}.`;
    throw new Error(message);
  }
  return body;
}

/** Channels the hub will take an export for. */
export function targets(s) {
  return hubFetch(s, '/exports/targets');
}

/** Send an export. The hub parses it and refuses anything that is not a pricing export. */
function sendExport(s, filename, csv) {
  return hubFetch(
    s,
    `/channels/${encodeURIComponent(s.channelId)}/exports?${new URLSearchParams({ filename })}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: csv,
    },
  );
}

/** Send a pull sheet. The hub records each sale once, however often the file arrives. */
function sendSales(s, filename, csv) {
  return hubFetch(
    s,
    `/channels/${encodeURIComponent(s.channelId)}/exports/sales?${new URLSearchParams({ filename })}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: csv,
    },
  );
}

/**
 * Which file this is, from its header — or an error before anything leaves the
 * browser. Never from the name: a renamed file is still what its columns say.
 */
export function kindOf(csv) {
  const firstLine = csv.slice(0, 500).split(/\r?\n/, 1)[0] ?? '';
  if (firstLine.includes(PRICING_HEADER)) return 'pricing';
  if (PULL_SHEET_HEADERS.every((h) => firstLine.includes(h))) return 'pullsheet';
  throw new Error(
    'This is neither TCGPlayer’s pricing export (Pricing → Export From Live) nor a pull sheet ' +
      '(Orders → Pull Sheet).',
  );
}

/**
 * Send either file to where it belongs, and say in a line what happened.
 * A pricing export is only stored, for a comparison; a pull sheet records sales.
 */
export async function sendFile(s, filename, csv) {
  const kind = kindOf(csv);
  if (kind === 'pricing') {
    const stored = await sendExport(s, filename, csv);
    return { kind, summary: `${stored.rows} listings, ready to compare` };
  }
  const result = await sendSales(s, filename, csv);
  const sales = `${result.recordCount} sale${result.recordCount === 1 ? '' : 's'}`;
  const problems = result.problems?.length
    ? ` (${result.problems.length} line${result.problems.length === 1 ? '' : 's'} could not be read — upload it on the channel card to see which)`
    : '';
  return {
    kind,
    summary: result.duplicate
      ? `already sent — ${sales}, nothing new to record`
      : `${sales} sent to be recorded${problems}`,
  };
}

/** The last thing that happened, for the popup. */
export async function record(result) {
  await chrome.storage.local.set({ lastResult: { ...result, at: new Date().toISOString() } });
  await chrome.action.setBadgeText({ text: result.ok ? '✓' : result.pending ? '…' : '!' });
  await chrome.action.setBadgeBackgroundColor({
    color: result.ok ? '#0f8a5f' : result.pending ? '#4f8cff' : '#c2622a',
  });
}

export function hubPage(s, path) {
  return `${s.hubUrl}${path}`;
}

/** Pickup orders: a TCGPlayer in-store order, as a draft order on the shop. */
function pickups(s, suffix = '', method = 'GET', body = undefined) {
  return hubFetch(s, `/channels/${encodeURIComponent(s.channelId)}/pickups${suffix}`, {
    method,
    ...(body
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
}

export const previewPickup = (s, order) => pickups(s, '/preview', 'POST', order);
export const createPickup = (s, order) => pickups(s, '', 'POST', order);
export const openPickups = (s) => pickups(s);
export const cancelPickup = (s, id) => pickups(s, `/${encodeURIComponent(id)}`, 'DELETE');
