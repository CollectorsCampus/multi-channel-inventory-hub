# Inventory Hub — TCGPlayer export extension

Turns a TCGPlayer in-store pickup order into a Shopify draft order (see [Pickup orders](#pickup-orders)),
and sends two TCGPlayer files to your hub the moment you download them, without a file picker:

- the **pricing export** (`TCGplayer__MyPricing_….csv`), which the TCGPlayer channel card
  compares against the hub; and
- a **pull sheet** (`TCGplayer_PullSheet_….csv`), whose sales the hub records — each sale
  once, keyed on its order and SKU, so sending the same pull sheet again records nothing new.

**It never logs in to TCGPlayer and never clicks anything there.** You press _Export From
Live_ yourself, in your own signed-in seller portal tab, exactly as before. The extension
only notices the file arriving and hands it to the hub. A pricing export changes nothing until
you compare it and choose what to apply; a pull sheet records its sales, exactly as uploading it
on the channel card does.

Works in Chrome and Edge (Manifest V3, version 116 or later).

## Install

1. In the hub, open **Settings → API keys** and create a key. Copy it — it is shown once.
2. Open `chrome://extensions` (or `edge://extensions`), turn on **Developer mode**, choose
   **Load unpacked**, and pick this `extensions/tcgplayer` folder.
3. The options page opens. Enter the hub's address (e.g. `https://hub.example.com`) and the
   key, click **Connect**, allow the extension to reach your hub, pick the TCGPlayer channel,
   and **Save**.

### Behind Cloudflare Access

If the hub's address is behind Cloudflare Access, the extension's requests are stopped at
Cloudflare before they reach the hub. Give it a **service token**:

1. In Cloudflare Zero Trust: **Access → Service Auth → Create Service Token**. Copy the client
   ID and secret (the secret is shown once).
2. In the hub's Access application, add a policy with the action **Service Auth** that
   includes that token.
3. In the extension's options, open **Behind Cloudflare Access?**, paste both, and
   **Connect**.

Requests then pass two checks: Access checks the token, the hub checks its API key. If the
token is missing or wrong, the popup says Access refused it rather than a vague network error.

Separately from the extension: Shopify's order webhook (`/api/webhooks/*`) cannot log in
either, so the Access application needs a **Bypass** policy for that path, or sales stop
reaching the hub. The hub verifies Shopify's signature on every delivery itself.

## Use

- In TCGPlayer's seller portal: **Pricing → Export From Live**. When the download finishes,
  the toolbar badge shows **✓** (sent), **…** (needs one click — see below) or **!** (failed;
  open the popup for the reason).
- In the hub, the TCGPlayer card's **Compare & link listings** section says
  _"A new export arrived …"_ with a **Compare it** button. Listings TCGPlayer holds fewer of
  than the hub — usually in-store or online sales the hub never heard about — are listed
  first, tagged _Probably sold_, with **Select these N** to fix them together.
- **Orders → Pull Sheet**: the sales on it are recorded in the hub and stock comes down. Do it
  **before you ship** — a pull sheet only lists orders still awaiting fulfilment, so an order
  shipped first drops off it and is never recorded. The popup says how many sales were sent, or
  that the file was already sent.

### When the badge shows **…**

An extension cannot read files from your Downloads folder, so it reads the export again from
the address TCGPlayer downloaded it from, using your TCGPlayer session. If TCGPlayer builds
the file inside the page instead, there is no address to read, and the popup's
**Send a file…** opens a page where you drop the file you just downloaded. That is still one
step instead of four.

## Pickup orders

### Set up once

1. In the Shopify Dev Dashboard, add the `write_draft_orders` scope to the hub's app, release
   a new version, and **install** that version on the store.
2. In the hub, on the Shopify channel's settings, fill in the two pickup customers (the number
   at the end of each customer's admin address):
   - **prepaid** orders, tax-exempt, because TCGPlayer collected the tax;
   - **pay-in-store** orders, **not** tax-exempt, or the counter sale charges no tax.

### For each order

1. Open the order in TCGPlayer's seller portal and click the extension, then **Make pickup
   order from this page**.
2. Check what each line matched. A line that should be a listing but shows as a custom item
   can be linked in the hub, then **Check again**. **Remove** anything that is not on the shelf; it
   is left off the draft, and nothing is taken off stock for it.
3. Choose **Paid online** or **Pay in store** — already chosen if you came from the orders
   list, which is where TCGPlayer shows it — and **Create draft order**.

Every line the hub can tie to a Shopify listing is that listing, and a single the hub holds but
Shopify does not carry gets one made. A custom item is only for what cannot be matched: not in
the hub, sealed product not linked to a listing, or a listing that could not be made.

A **prepaid** order is completed and marked paid.

A **pay-in-store** order stays a draft, and there is one extra step, because Shopify POS does
not show a draft that an app created:

1. Open the draft in the Shopify admin (the extension links to it) and **Duplicate** it.
2. In POS, open the **copy** from the order drafts, with the Channel filter set to _Admin_.
3. Check the cart against the draft, then take payment.

Always ring up the copy. The hub does not recognise a cart built by hand, so the singles on it
never come off stock.

The preview of a pay-in-store order says when the counter needs care: **the copy charges the
shop's price**, so change it at the counter where it differs from TCGPlayer's, and POS may not
add something the shop shows as sold out. POS does not add a draft product either, so a single
the hub has in stock is put on sale when the draft order is made.

**Stock comes off when the order is checked out**, not when the draft is made: at once for a
prepaid order, and when the copy is paid for a pay-in-store one. Until then it is still for sale
in the shop. The hub takes what is on the pickup, so if the customer leaves something behind at
the counter, add it back in the hub. A pull sheet listing a pickup order is left alone.

If nobody comes, **Cancel** it from _Pickup orders_: that deletes the draft and any copy of it.
A listing made or put on sale for the order stays as it is.

The extension reads the order number and the products table only, when you click. From the
orders list it notes each order number and whether the buyer paid. It never reads a name or
an address.

## Privacy and TCGPlayer's terms

- The API key, the hub address and any Access service token live in this browser's extension
  storage and are sent nowhere but your hub. The key can be revoked in the hub, and the token
  in Cloudflare, at any time.
- Only files named like a pricing export or a pull sheet are touched, and the first line must
  carry that file's header before anything is sent. The hub parses it again and refuses anything
  else. A pull sheet holds products and order numbers, no customer details. **Shipping exports
  and packing slips, which carry customers' names and addresses, are never read.**
- TCGPlayer's API terms prohibit collecting their content by "automated means", naming
  browser plugins and add-ons. This extension downloads nothing on its own — it moves a file
  you exported by hand — and pickup orders read the page you have open, when you click. Whether
  that is acceptable is TCGPlayer's call, not ours. Ask
  seller support if your account matters to you more than the saved clicks.
