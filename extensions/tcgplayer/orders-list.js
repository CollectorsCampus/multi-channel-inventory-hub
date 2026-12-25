/**
 * Remembers each listed order's "Buyer Paid" value, so a pickup order opened
 * from the list arrives with "Paid online" or "Pay in store" already chosen.
 * An order's own page does not say.
 *
 * Reads two cells per row, the order number and Buyer Paid. No names. Kept in
 * this browser only.
 */
(() => {
  const KEEP = 500;
  let timer;

  async function remember() {
    const found = {};
    for (const table of document.querySelectorAll('table')) {
      const headers = [...table.querySelectorAll('thead th')].map((th) => th.innerText.trim());
      const numberAt = headers.indexOf('Order #');
      const paidAt = headers.indexOf('Buyer Paid');
      if (numberAt < 0 || paidAt < 0) continue;

      for (const row of table.querySelectorAll('tbody tr')) {
        const number = row.cells[numberAt]?.innerText.trim() ?? '';
        const paid = row.cells[paidAt]?.innerText.trim().toLowerCase();
        if (/^[A-Za-z0-9-]{6,40}$/.test(number) && (paid === 'yes' || paid === 'no')) {
          found[number] = paid === 'yes';
        }
      }
    }
    if (Object.keys(found).length === 0) return;

    const { paidByOrder = {} } = await chrome.storage.local.get('paidByOrder');
    const merged = Object.entries({ ...paidByOrder, ...found }).slice(-KEEP);
    await chrome.storage.local.set({ paidByOrder: Object.fromEntries(merged) });
  }

  // The portal draws its table after the page loads and redraws it in place.
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(remember, 500);
  }).observe(document.body, { childList: true, subtree: true });
  remember();
})();
