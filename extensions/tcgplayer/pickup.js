import { cancelPickup, createPickup, openPickups, previewPickup, settings } from './hub.js';

const s = await settings();
const $ = (id) => document.getElementById(id);
const { pickupDraft: order } = await chrome.storage.local.get('pickupDraft');

const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const BECOMES = {
  listed: 'Shopify listing',
  create: 'New draft listing',
  custom: 'Custom item',
};

function say(text, tone = '') {
  $('status').textContent = text;
  $('status').className = tone;
}

/** Everything from the page or the hub goes in as text, never as markup. */
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function adminLink(pickup, text) {
  const link = element('a', text);
  link.href = pickup.adminUrl;
  link.target = '_blank';
  link.rel = 'noreferrer';
  return link;
}

function showWarnings(warnings) {
  $('warnings').replaceChildren(...warnings.map((w) => element('li', w, 'error')));
}

function paid() {
  return document.querySelector('input[name="paid"]:checked')?.value;
}

async function preview() {
  if (!order) {
    say('Open an order in TCGPlayer and click the extension there.');
    return;
  }
  $('order').textContent = `TCGPlayer order ${order.orderNumber}`;
  say('Checking the hub…');
  $('create').disabled = true;

  const result = await previewPickup(s, {
    orderNumber: order.orderNumber,
    lines: order.lines,
    ...(paid() ? { prepaid: paid() === 'yes' } : {}),
  });

  if (result.existing) {
    $('review').hidden = true;
    say(
      `This order already has draft ${result.existing.draftOrderName} (${result.existing.status}).`,
      'ok',
    );
    return;
  }

  $('lines').replaceChildren(
    ...result.lines.map((line) => {
      const row = element('tr');
      const becomes = element('td', BECOMES[line.kind]);
      const notes = [
        line.note,
        line.onHand !== undefined && line.onHand < line.quantity
          ? `The hub shows ${line.onHand} on hand.`
          : null,
      ].filter(Boolean);
      for (const note of notes) becomes.append(element('div', note, 'muted'));
      row.append(
        element('td', line.name),
        element('td', String(line.quantity)),
        element('td', money(line.unitPrice)),
        becomes,
      );
      return row;
    }),
  );
  $('review').hidden = false;
  say(
    paid()
      ? `Will be created on ${result.shop}.`
      : 'Choose how it is paid. Shown below as pay in store.',
  );
  $('create').disabled = !paid();
}

async function refreshOpen() {
  const open = await openPickups(s);
  if (open.length === 0) {
    $('open').replaceChildren(element('li', 'Nothing waiting.', 'muted'));
    return;
  }
  $('open').replaceChildren(
    ...open.map((pickup) => {
      const item = element(
        'li',
        `${pickup.draftOrderName} — ${pickup.orderNumber} (${pickup.prepaid ? 'paid online' : 'pay in store'}) `,
      );
      if (pickup.adminUrl) item.append(adminLink(pickup, 'Open in Shopify'), ' ');
      const cancel = element('button', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = () =>
        run(async () => {
          if (
            !confirm(
              `Cancel pickup ${pickup.orderNumber}? Its draft order, and any copy of it, is deleted and the stock is returned.`,
            )
          ) {
            return;
          }
          const result = await cancelPickup(s, pickup.id);
          showWarnings(result.warnings);
          say(`Cancelled ${pickup.orderNumber}.`, 'ok');
          await refreshOpen();
        });
      item.append(cancel);
      return item;
    }),
  );
}

async function run(action) {
  try {
    await action();
  } catch (error) {
    say(error.message, 'error');
  }
}

for (const radio of document.querySelectorAll('input[name="paid"]')) {
  // What each line becomes depends on this.
  radio.onchange = () => run(preview);
}
if (order && typeof order.paid === 'boolean') {
  document.querySelector(`input[value="${order.paid ? 'yes' : 'no'}"]`).checked = true;
}

$('recheck').onclick = () => run(preview);
$('create').onclick = () =>
  run(async () => {
    $('create').disabled = true;
    say('Creating the draft order…');
    try {
      const result = await createPickup(s, {
        orderNumber: order.orderNumber,
        lines: order.lines,
        prepaid: paid() === 'yes',
      });
      $('review').hidden = true;
      say(
        result.alreadyExisted
          ? `This order already has draft ${result.pickup.draftOrderName}.`
          : result.pickup.status === 'completed'
            ? `Order created from ${result.pickup.draftOrderName} and marked paid.`
            : `Draft ${result.pickup.draftOrderName} is ready. Duplicate it in Shopify, then load the copy in POS.`,
        'ok',
      );
      if (result.pickup.status === 'open' && result.pickup.adminUrl) {
        $('status').append(' ', adminLink(result.pickup, 'Open the draft'));
      }
      showWarnings(result.warnings);
      await refreshOpen();
    } finally {
      $('create').disabled = false;
    }
  });

await run(preview);
await run(refreshOpen);
