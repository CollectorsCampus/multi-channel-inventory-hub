# Changelog

Notable changes, newest first. This project follows [semantic versioning](https://semver.org):
while it is `0.x`, a minor bump may contain breaking changes, and those are called out here.

## [Unreleased]

## [0.16.22] — 2027-01-01

The repricing sweep finds sets that other catalogues name without their set code. No migration
and no new scope.

### Fixed

- The repricing sweep no longer reports `tcgcsv has no set named …` for sets that tcgcsv
  lists with a code in front, such as "OP07: 500 Years in the Future". Those cards now get a
  market price, and their rarity minimums apply.
- A sweep with more than five problems lists the rest under "Show more".

## [0.16.21] — 2026-12-30

"Sweep now" no longer times out, and the screens use the whole window. No migration and no new
scope.

### Changed

- Pages use the full width of the window instead of a column in the middle.
- A channel’s tag and custom field rules show 25 at a time, with a filter box.

### Fixed

- "Sweep now" no longer fails with a timeout (such as Cloudflare's error 524) on a store with
  many listings. The sweep now runs in the background, and the panel shows when it finishes and
  what it did, the nightly one included.

## [0.16.20] — 2026-12-30

Minimum prices by rarity. **One migration** (an added column), applied at start-up; no new scope.

### Added

- **Minimum price by rarity**, in a channel's repricing rules. Each replaces the general floor
  for cards of that rarity. Rarity comes from the catalogue and is filled in by the price sweep,
  so run a sweep once after updating. Contains a migration.

### Changed

- A price under its minimum is now raised to it without waiting for review, the general floor
  included. Anything the market asks above the minimum is still judged by your auto-apply limits.

### Fixed

- On the Match screen, a single-variant Shopify product can now match a name exactly. Its
  " - Default Title" ending used to hold every such match down to a partial one.
- On Compare & link, the box at the top of a table no longer ticks matches made on the name
  alone. Tick those one at a time.
- Saving the repricing form no longer drops the smallest-change setting, where one is set.

## [0.16.19] — 2026-12-30

Apply listing rules to every listing at once. No migration and no new scope.

### Added

- **Apply to all**, on a channel's "Apply listing rules to existing listings". It runs on the
  server, so you can close the page. It shows its progress, can be paused or stopped, carries
  on after a restart, pauses itself when a whole batch fails, and can retry what failed.
  Finished listings drop off the list until the rules change.

### Fixed

- A long product name no longer pushes that list's table past the edge of the channel card.

## [0.16.18] — 2026-12-29

Draft tag rules for sets that have none. No migration and no new scope.

### Added

- **Draft rules for sets without one**, under a Shopify channel's new-listing rules. Each set
  you hold on the channel with no set tag rule gets a suggested tag: the one its listings
  already carry, else a matching tag from your store, else a new one spelled from the set name.
  Nothing is kept until you press Add and then Save.

### Changed

- The store's tag list is read up to 10,000 tags, up from 500.
- A channel may hold up to 2,000 tag rules, up from 500.

## [0.16.17] — 2026-12-29

Select all and jump to a page on Inventory, and clearer matches when linking. No migration.

### Added

- **Select all on the Inventory page.** A checkbox at the top of the table ticks every row on
  that page. Adding to a channel still takes 50 at a time, and says so when more are ticked.
- **A page number box.** Type a page next to the Previous and Next buttons and press Enter.

### Changed

- **Matches under "In the hub" show the condition, printing and language** that linking would
  use, and the hub's card number, so a same-name card from another set stands out.
- Ticked inventory rows now clear when you re-sort or change the rows per page.
- Minor and patch dependency updates, including NestJS 11.2.15 and BullMQ 6.9.1.

## [0.16.16] — 2026-12-27

Ingest a whole game in the background, and tell export comparison rows apart. No migration.

### Added

- **Ingest a whole game in the background.** Choosing more than ten sets on the Catalog page now
  reads them one at a time on the server, about five seconds apart, with progress, Pause and
  Stop. It carries on with the page closed and after a restart, and pauses itself if five sets in
  a row fail.

### Changed

- **The export comparison says which copy each row is.** Listings and hub items now show
  condition, printing, language and card number. **Find a match** adds pictures, TCGplayer links
  and marks for same set, number and condition, and puts those results first.
- **Channel chips on the Inventory page show which platform they are.** A green bag for Shopify
  and a blue card for TCGPlayer, with the channel's name on hover.

## [0.16.15] — 2026-12-27

Two inventory entries that are the same card can be merged. No migration.

### Added

- **Merge two inventory entries that are the same card.** Tick both on the Inventory page and
  choose which to keep. The other's stock history moves to it and its row goes. It must hold
  nothing and be on no channel; no quantity moves. Admin only.

## [0.16.14] — 2026-12-26

The hub can make a file that lowers TCGPlayer quantities. No migration.

### Added

- **Lower TCGPlayer quantities from the hub.** Comparing a pricing export now lists the linked cards TCGPlayer holds more of than you have for sale, and makes an upload file that takes the ticked ones off. Cards sold on another channel start ticked; the rest may be stock added on TCGPlayer and do not. Copies held for pickup orders count as already gone. A file is made only from an export under an hour old, and a listing goes in one file per export. Upload it once: a second upload subtracts again.

## [0.16.13] — 2026-12-26

Pickup orders use the shop's listings for singles. No migration.

### Changed

- **Pay-in-store pickup orders use the shop's listings for singles again**, as prepaid ones do; a custom item is only for what the hub or the shop does not have. A single in stock is put on sale when the draft is made, because POS does not add a draft product. A copy of the draft charges the shop's price, and the preview says which lines differ from TCGPlayer's.

## [0.16.12] — 2026-12-26

TCGPlayer singles into the hub and onto Shopify. No migration.

### Added

- **Bring TCGPlayer singles into the hub**, on the channel card under Compare & link listings. Every single the latest pricing export shows in stock is matched to the catalogue by set, name and card number, taken into stock at TCGPlayer's count and linked at its price, one set at a time with a progress line and a stop button. A card the hub already holds is linked and keeps the hub's count; anything without exactly one match is listed with the reason. Nothing is listed on any other channel, and running it again takes in only what is new.
- **List singles**, on a Shopify channel card. Checks the whole store first and changes nothing: cards already there are linked by the hub's code rather than made again, a card with another condition there gets a variant on that product, and the rest become new products with the channel's listing rules, priced at the TCGPlayer price and never below the channel's minimum. Runs a few at a time with a stop button. New and existing drafts stay drafts unless **Put them on sale** is ticked.

### Fixed

- Publishing a listing again no longer brings back a product the seller has archived.

## [0.16.11] — 2026-12-25

Pickup stock at checkout, and comparisons that respect the reserve. No migration. **Update the hub before reloading the extension**, or the preview shows no Remove button.

### Changed

- **A pickup order takes stock when it is checked out**, not when the draft is made. A prepaid order is checked out at once; a pay-in-store one when its copy is paid, which the hub learns from the order webhook (orders of custom items alone included) or from the Pickup orders list. Until then the item is still for sale in the shop, and one sold meanwhile raises an oversell alert.
- A pull sheet listing a pickup order no longer records its sales; the pickup does.
- **Compare & link listings compares with what is for sale**, not with what is on hand, so a reserved copy no longer reads as a difference or a probable sale. Setting the hub's count from TCGPlayer, or from a storefront while linking, keeps the reserve and adds it on top. Where TCGPlayer is still listing reserved copies, the row says so and is left out of bulk selection.

### Added

- **Remove** lines in the pickup preview, for what is not on the shelf.

## [0.16.10] — 2026-12-25

Pay-in-store pickups that work with the counter. No migration.

### Changed

- **Pay-in-store pickup orders** are built for how the counter can actually open them. Shopify POS does not show a draft an app created, so staff duplicate it in the admin and load the copy. A copy resets listing prices and POS would not load a sold-out single, so singles are now custom items at TCGPlayer's price; sealed product keeps its listing, with a warning when the shop's price or stock could trip up the counter. Prepaid orders are unchanged.
- The hub follows copies of its pickup drafts: a checked-out copy completes the pickup, and cancelling deletes copies too.
- The extension links to the draft in the Shopify admin.

## [0.16.9] — 2026-12-24

In-store pickup orders from TCGPlayer. **Contains a migration** (`pickup_orders`).

### Added

- **Pickup orders.** The browser extension reads a TCGPlayer in-store pickup order's number and products (never the buyer's name or address) and the hub turns it into a Shopify draft order: the shop's listing where there is one, a new draft listing for a single the shop lacks, a custom item otherwise. A prepaid order is completed and marked paid; a pay-in-store one waits to be checked out in POS, or cancelled, which returns the stock. The stock is taken once — the shop's order webhook and a later pull sheet record nothing more.
- Shopify: two channel settings for the customers pickup drafts go under.

### Fixed

- A sale that had oversold was not remembered as applied, so the same sale arriving again could take stock a second time.

### Upgrading

- To use pickup orders, add the `write_draft_orders` scope to the Shopify app, release a new version, **install it** on the store, and set the two pickup customers on the channel. Reload the extension.

## [0.16.8] — 2026-12-20

Dependency refresh only. No migration, no behaviour change.

### Changed

- In-range updates across the workspace: NestJS 11.2.14, bullmq 6.9.0, fastify 5.12.10, nodemailer 10.6.8, jose, `@fastify/cookie`, and the lint and build tooling.

### Security

- Two Dependabot alerts cleared by `pnpm.overrides`, both exact-pinned under Prisma 6's config package: `effect` (ReDoS, fixed in 3.22.1) and `deepmerge-ts` (fixed in 8.0.0). Neither was reachable here. `prisma migrate deploy` was run from an empty database with both overrides.

## [0.16.7] — 2026-12-19

The hub's code leaves the Shopify SKU field. No migration.

### Changed

- **Shopify: the hub's code moves out of the SKU field and into a variant metafield**
  (`inventory_hub.code`, type `id`). The SKU field is the seller's, and for a TCG store it is where
  the manufacturer's item code belongs. The metafield is unique across the shop and
  `productVariantByIdentifier` looks it up exactly, so creation stays idempotent. Listings stamped
  before the move are still found (the SKU search remains as a fallback), and the matcher, the
  cross-channel linker and the Unlinked page read the code from either place via the new
  `ChannelListing.hubSku`. **The store needs the metafield definition created once** before new
  listings are stamped; until then creation falls back to the old SKU check. Nothing moves
  existing listings by itself — that is a separate, reviewed step, and
  `private/dev/migrate-hub-codes.mjs` (untracked) is that step: it moves a SKU that is a hub code into
  the metafield and blanks the SKU in the same mutation, and never touches a seller's own SKU.

## [0.16.6] — 2026-12-19

The Unlinked page gets new-tab and admin links, the inventory page can ask "on Shopify but not on
TCGPlayer", and the item page shows more about the store listing.

**No schema migration** — a drop-in on 0.16.5.

### Added

- **Filter the inventory by what is linked where.** Two new dropdowns on the inventory page,
  "Linked on" and "Not linked on", answer questions like "what is on Shopify but not on
  TCGPlayer?". "Linked" means an allocation carrying a listing id — a real listing the hub
  drives — so a row intake left behind does not count as being on a channel. The existing
  "channel" filter is unchanged and still means "has any allocation there". The API takes
  `linkedChannelInstanceId` and `notLinkedChannelInstanceId` on `GET /inventory`, which combine
  with each other and with every other filter.
- **Each unlinked listing links to its page in the Shopify admin.** The product name is now a link
  (marked ↗, new tab) straight to that variant in the admin. It is built during the scan from ids
  the enumeration already reads, so it costs no extra Shopify request per row. `ChannelListing`
  gained an optional `adminUrl`; a connector that cannot form one omits it and the name stays
  plain text. No new scope — `read_products` already covers it.
- **The item page links to the TCGPlayer seller page.** A "TCGplayer seller" link beside the
  public one, to `store.tcgplayer.com/admin/product/manage/<product id>`.
- **The item page shows the store's barcode and seller SKU.** Read live from each linked listing,
  as the store links beside them already are, so there is no extra request and no stored copy to go
  stale. The seller SKU is shown only when it is the seller's own code — often the manufacturer's
  item code on sealed product — and is dropped where the field holds a code this hub wrote.
  `ListingUrlResult` gained optional `barcode` and `sku`.

### Changed

- **The Unlinked page opens its links in a new tab.** "Link →" now opens the manual-link panel in
  a new tab, so the list you are working down — and the scan that produced it — is still there
  when you come back.
- **Linking a match defaults the condition to Sealed**, not Near Mint, in both the manual-link
  panel and the review list. A condition read from a listing's title still wins in the review list;
  the default applies only where the title said nothing, and that row still warns that it implied
  no condition.

### Changed

- **The Unlinked page opens its links in a new tab.** "Link →" now opens the manual-link panel in
  a new tab, so the list you are working down — and the scan that produced it — is still there
  when you come back.

### Added

- **Each unlinked listing links to its page in the Shopify admin.** The product name is now a link
  (marked ↗, new tab) straight to that variant in the admin. It is built during the scan from ids
  the enumeration already reads, so it costs no extra Shopify request per row. `ChannelListing`
  gained an optional `adminUrl`; a connector that cannot form one omits it and the name stays
  plain text. No new scope — `read_products` already covers it.

## [0.16.5] — 2026-12-18

The manual-link panel finds items by a loosely typed game, and by TCGPlayer id.

**No schema migration** — a drop-in on 0.16.4.

### Fixed

- **The manual-link panel found nothing when a game was typed the way it is spoken.** The game box
  was an exact, case-sensitive match against the catalogue's own spelling, and tcgcsv files
  Lorcana under "Lorcana TCG" — so "Lorcana", the word on every box, matched no item and the page
  blamed the set for not being ingested. The game is now resolved against the games the catalogue
  actually holds: exact first, then ignoring case, then containment either way, and the first tier
  that finds anything wins, so "Magic" is never widened to "Magic: Arena". The empty-result message
  now suggests clearing the game box when one was given.

### Added

- **Find an item by its TCGPlayer product id.** The manual-link panel has an optional box for the
  number in a TCGPlayer product page's address. It names one product, so it brings that item up
  directly — and selects it when it is the only one — instead of asking for a name. Product level:
  the `TCGplayer Id` column of a pricing export names one condition of one printing and is not
  found, and the message says so. Only TCGPlayer and tcgcsv ids are looked up, since CardTrader's
  and Cardmarket's are plain integers that would otherwise collide.

## [0.16.4] — 2026-12-17

A page listing everything on the store that the hub is not linked to.

**No schema migration** — a drop-in on 0.16.3.

### Added

- **An Unlinked page: every listing on the store that nothing in the hub is linked to.** `/match`
  proposes links one set at a time, which answers "what could these be?" but never "what is on
  the storefront that the hub knows nothing about?". The new **Unlinked** page in the top
  navigation scans the whole channel and lists every listing no allocation points at, with a
  filter over title, SKU and barcode, a status filter, and a **Link →** on each row that opens the
  match screen's manual link with that listing already filled in. Reads only. A row whose seller
  SKU is a code this hub wrote is marked: a link existed once and re-matching it is certain.
  Backed by `POST /channels/:id/match/unlinked`, which reads every page of the channel (refusing,
  not truncating, a store too large for one scan) and reports a channel's own error message in
  place of a bare 500.

## [0.16.3] — 2026-12-16

A filter for the ingest panel's list of sets.

**No schema migration** — a drop-in on 0.16.2.

### Added

- **Filter the sets in Catalog → Ingest.** A source can offer hundreds of sets (tcgcsv's
  accessory categories alone are 302), and picking a few meant finding and ticking each by hand.
  A filter box now narrows the list by name, and **Select shown** picks what is showing.
  A comma means "or", so `ultra pro, bcw, vault x` shows all three brands at once. Selection
  survives a change of filter, and the panel says how many selected sets the current filter is
  hiding, since a run ingests every selected set, visible or not.

## [0.16.2] — 2026-12-15

Dependency fixes only. **Nothing changes in how the hub behaves**, and there is
**no schema migration** — a drop-in on 0.16.1.

### Security

- **Cleared five Dependabot advisories in build tooling** (`glob` and `minimatch`, via
  `@nestjs/cli` 12), plus a sixth that the upgrade itself introduced (`minimatch` 11.0.9,
  pinned exactly by that release, now held at 11.0.10). All were in the build tree — the
  published image installs production dependencies only — so none was reachable in a
  running hub; this keeps the advisory list honest rather than closing a hole.
- **Two advisories remain open on purpose** (`effect` and `deepmerge-ts`, both inside
  Prisma's config loader, which only ever reads this project's own config file). Clearing
  them means the Prisma 7 major, which is a deliberate upgrade of its own.

## [0.16.1] — 2026-12-14

Link what the TCGPlayer comparison could not, and send pull sheets from the browser.

**No schema migration.**

### Added

- **Find a match for a listing the hub does not know.** Each row under "listings the hub does
  not know" has a **Find a match** search over what the hub holds and the local catalogue,
  starting from the listing's name without TCGPlayer's qualifiers. Link a held item directly,
  or a catalogue product with its condition, printing and language — prefilled from what
  TCGPlayer says about the listing — adding it to the hub at 0. Nothing is proposed for you:
  the comparison already found no exact name, so the match is yours to judge.
- **The extension sends pull sheets too.** Download one (Orders → Pull Sheet) and its sales
  are recorded in the hub, exactly as uploading it on the channel card does — each sale once,
  so sending the same sheet again records nothing new. The popup says how many sales went, or
  that the file was already sent. Files are told apart by their header, never their name.
  Through a new `POST /channels/:id/exports/sales`, which an editor's key can call; the
  channel card's upload stays admin-only.

## [0.16.0] — 2026-12-14

Catch the sales TCGPlayer saw and the hub did not, sooner.

**Contains a schema migration** (`channel_exports`), additive, applied by the entrypoint.

### Added

- **A browser extension that sends TCGPlayer's pricing export to the hub** when you
  download it (`extensions/tcgplayer`, Chrome and Edge — see its README). It never logs in
  to TCGPlayer or clicks anything there: you still press Export From Live yourself, and the
  file is handed to the hub instead of sitting in Downloads. Nothing changes until you
  compare it.
- **API keys in Settings.** Create, list and revoke your own keys — what the extension signs
  in with. A key's secret is shown once; keys can only be managed from a signed-in browser,
  never with another key.
- **The hub keeps the exports it receives** (the newest ten per channel), so the TCGPlayer
  card says when it was last compared, offers **Compare it** when the extension has sent a
  new one, and can **compare the last export again** without another upload.
- **"Probably sold" comes first.** Where TCGPlayer holds fewer than the hub — a kiosk or
  online sale the hub never heard about — the row is tagged and listed first, those also on
  the storefront at the top, with **Select these N** to fix them together.
- **A daily sales summary email** (Settings → Email alerts): what sold the day before on each
  channel, units per item, with oversells and sales for unlinked listings called out — to
  check against TCGPlayer's and Shopify's own order lists. Sent at the hour you choose in
  your time zone, even on a day with no sales, with a preview and a send-now button.
- **The extension works behind Cloudflare Access** with an optional service token, and says
  so plainly when Access turns it away.

### Changed

- **Oversell alerts are warnings by default, and say what oversold.** The severity is a
  setting (Settings → Email alerts → Raise oversells as), so a ledger still catching up with
  the shelves no longer emails a critical alert for every sale of an uncounted item. Each
  alert now names the item and the order, and links to the item's page.
- **Ingest is first on the Catalog page**, above search and the sets held.

### Fixed

- **About half of all API keys would have been refused.** A key's secret is base64url,
  whose alphabet includes `_`, and the key was split on every underscore. No key had been
  created through the hub before, so nothing was affected — the first one would have been.
- **The startup log now lists every catalog source.** `imported` registers after the list was
  printed, so it was missing from "Registered catalog source(s)" although it was registered.

## [0.15.0] — 2026-12-13

Finish the TCGPlayer comparison in bulk, then carry the links over to the storefront.

**No schema migration** — a clean drop-in on 0.14.1.

### Added

- **Find these items on the storefront.** Below the TCGPlayer comparison, a new section
  searches every listing on each storefront channel (Shopify) for the items linked on
  TCGPlayer but not linked there yet, and offers each with its evidence — the hub's own SKU
  code, an external id, name and set, or a name resemblance — so one item ends up tied to
  its TCGPlayer id and its Shopify listing. Ties are never resolved for you: two listings
  for one item, or one listing fitting two items, wait for you to pick. Searching changes
  nothing.
- **Linking keeps the store's count by default.** Each offered listing shows the store's
  current stock beside the hub's. Where they differ, linking first sets the hub to the
  store's number, so nothing on the storefront changes; pushing the hub's count instead is
  an explicit choice in the confirmation. (On real data most items linked from an export
  are not yet counted in the hub, and pushing 0 would take them off sale.)

### Changed

- **Set several hub counts from TCGPlayer at once.** The "TCGPlayer and the hub disagree"
  table has checkboxes, select-all and a confirmed bar, as linking does. A row whose item
  is also on another channel says so, and the confirmation counts them — setting the hub's
  count updates those listings too.
- Channels are named with their connector in these screens, since a business usually names
  both its stores after itself.

## [0.14.1] — 2026-12-13

Linking a whole TCGPlayer export no longer takes a click per row.

**No schema migration** — a clean drop-in on 0.14.0.

### Changed

- **Compare & link listings: tick and link in one go.** Every proposed row has a checkbox,
  each table a select-all, and a **Link selected (N)** bar stays pinned to the bottom of the
  screen while you scroll. It asks once, shows its progress, and names any listing it could
  not link while the rest still land. A row matching several products is ticked by picking
  its product, so select-all never chooses between them for you, and a row whose item
  already drives another listing cannot be ticked.

### Fixed

- The comparison tables wrap long product names instead of pushing the "In the hub" column
  off the edge of the card.

## [0.14.0] — 2026-12-13

TCGPlayer's listings can finally be linked. TCGPlayer has no seller API, so its pricing
export is the only description of what a store sells there; uploading it now shows which
listings the hub already drives, where the two disagree on quantity, and which could be
linked to items the hub knows by exactly the same name.

**No schema migration** — a clean drop-in on 0.13.0.

### Added

- **Compare & link listings** (a section on the TCGPlayer channel card). Upload the
  `MyPricing` export and get, with nothing written:
  - listings already linked, with TCGPlayer's quantity beside the hub's and a
    **Set hub to N** button where they differ (recorded as a stock correction — and, for an
    item also pooled on Shopify, pushed there like any other count);
  - listings with exactly one hub item or catalogue product of the same name, each with a
    **Link** button, plus a confirmed bulk link for those whose name _and_ set both match;
  - listings matching several products, reported for you to choose and never picked;
  - listings the hub does not know, and stocked hub items the export does not list.

  Non-singles (sealed product, sleeves, deck boxes, playmats) by default; singles are one
  click away. Matching is exact-name only — TCGPlayer's names are the ones tcgcsv
  republishes, so anything looser would invent links. Linking credits no stock, and a new
  link takes TCGPlayer's current price, so the next price download changes nothing until a
  price is deliberately changed.

- `POST /channels/:id/match/compare` and `POST /channels/:id/match/link-item`. The second
  links a listing to an item the hub already holds, including one entered by name with no
  catalogue reference, under exactly the same refusals as `/match/confirm`.
- Connector SDK: `LiveListingState.description` — an optional title, set, product line and
  condition a connector can report alongside an inventory import.

### Fixed

- **Stock changes no longer fail a job for every linked TCGPlayer listing.** Every change to
  an item queues a quantity push to each channel it is pooled on, and a file-based channel
  cannot accept one; the push is now skipped quietly instead of failing with a warning in
  the log. Nothing reached this before, because no TCGPlayer listing had ever been linked.

## [0.13.0] — 2026-12-06

TCGPlayer opened its Palworld category, and the cards that arrived through the stopgap
source can now meet it: one run merges a whole game's rows into the marketplace's, matched
by collector number. Also clears three months of accumulated dependency advisories.

**No schema migration** — a clean drop-in on 0.12.0.

### Added

- **Merge a game into another, by collector number** (a panel on the catalog screen, admin
  only). For a game whose cards were taken in through a stopgap source — Bushiroad's
  Palworld database, a hand-built import — before a marketplace catalogue carried it. The
  duplicates panel cannot see these pairs: the two sources agree on neither the game
  spelling nor the card name, only on the printed collector number. You name both games —
  the assertion that they are one game is yours to make, not the software's — and items
  are paired by exact, unique number, previewed, and each folded into its marketplace
  counterpart. Stock, channel links and history move; the marketplace side's name and set
  spellings survive, which is what lets the repricing sweep price the cards afterwards.
  Anything unnumbered, ambiguous, or contradicted by a shared platform id is skipped with
  its reason, never guessed.

### Fixed

- Removed a zero-byte file accidentally committed with the Palworld source.

### Security

- **58 of 61 open Dependabot advisories cleared.** In the runtime image: `nodemailer`
  9.0.5 → **10.6.4** (a major; its only breaking change is requiring Node 20, and the image
  runs 24 — it now ships its own types, so `@types/nodemailer` is gone), `fastify` 5.12.8,
  `fast-uri` 3.1.9 / 4.2.4, `@nestjs/platform-fastify` 11.2.12, `zod` 4.6.7, `js-yaml`
  5.5.1. In the build and test toolchain only: `vite` 6.4.6, `vitest` 4.1.12, `seroval`
  1.8.6, `source-map-js` 1.3.0, `brace-expansion` 1.1.22, `js-yaml` 4.3.3. Everything
  else moved to the newest release inside its existing range.
- **Three remain, deliberately.** `deepmerge-ts` 7.1.5 and `effect` 3.21.0 are exact-pinned
  by Prisma's config loader, which only ever reads this project's own `prisma.config` —
  never untrusted input — and even Prisma 7 still pins a vulnerable `effect`. `glob` 13.0.6
  is exact-pinned by `@nestjs/cli` 11, a build tool that does not ship in the image.
  Forcing any of them under an exact pin risks breaking `migrate deploy` at container start
  or the build, for advisories whose preconditions do not hold here.

## [0.12.0] — 2026-08-22

The catalogue no longer stops at what somebody else publishes: a hand-built card list can
be imported and then flows through intake, matching and Shopify listing creation like any
other source's cards. Built for the newly launched Neuroscape TCG, which no marketplace
catalogue carries, and reusable for whatever launches next.

**No schema migration** — a clean drop-in on 0.11.0.

### Added

- **Import a card list** (`POST /catalog/import`, and an Import panel on the catalog
  screen, admin only). A JSON file of cards — name, id, optional set, collector number and
  image URL — lands in the local catalog under a new `imported` source, namespaced so two
  imported games' ids can never collide. Imported cards are searchable at intake,
  intakeable, and listable on a channel; their listing SKU codes carry the imported id, so
  a rebuilt hub re-derives the links like any other source's.
- **The `imported` catalog source**, answering search and by-id lookups from the local
  database. It deliberately cannot be bulk-ingested — the local catalog _is_ its store —
  and the ingest panel says so rather than offering it.

### Changed

- **Re-importing a list is safe, and useful**: identity follows the standing
  fill-empty-only rule (an import can never rename a card), while a **changed image URL is
  replaced** — the one argued exception, because import exists for sites whose image links
  expire, and an imported row's image can only ever have come from an earlier import. The
  day a real catalogue source picks up an imported game, its rows arrive separately and
  the duplicates screen migrates them — matching collector numbers are its strongest
  evidence tier.

## [0.11.0] — 2026-08-21

The inventory browser grows into a workbench, repricing learns that up and down are
different risks, and the catalogue can find and heal its own duplicates.

**Contains a schema migration** — `collector_number` on catalog items, additive and
nullable, applied automatically on start. It begins empty everywhere: **re-ingest a set to
fill it in** for the items you hold, under the usual never-overwrite rule.

### Added

- **Select rows and add them all to a channel, priced from the market.** Tick items in the
  inventory browser, pick a channel, preview, confirm. Each is priced at what the channel's
  repricing policy says its condition sells for — not the raw market figure, or the next
  sweep would immediately propose changing every price this just set. A condition the
  policy declares no percentage for is skipped and says so, never guessed at; so is
  anything no source prices at all. Items the nightly sweep has never seen are priced by
  asking the sources live, through the same code the sweep itself uses.
- **Filter by several conditions at once.** The condition filter is now toggle chips —
  NM and LP together is one view, not two passes. None selected still means everything.
- **Sort by price.** The channels column orders by an item's _lowest_ asking price across
  its channels, and the header says so. Unpriced items go last in both directions.
- **A Duplicates panel on the catalogue page.** Finds the same product recorded twice —
  usually a card taken in through Scryfall beside its tcgcsv row, where the two shared no
  id — ranked by how sure the evidence is. You pick which row survives, per group; merging
  moves everything onto it and carries the other's ids over, so the pair can never split
  again. Same-named cards with different collector numbers are reprints and are never
  offered.
- **Separate auto-apply thresholds for price rises and drops.** A price rising on its own
  loses a sale; one falling on its own gives away margin. The single threshold becomes
  two boxes, pre-filled from what a stored policy already enforces — every existing policy
  behaves exactly as it did until you next save it.

### Fixed

- The build now fails if a pnpm dependency override stops reaching the lockfile, instead
  of silently reinstalling versions with known advisories while CI stays green.

## [0.10.2] — 2026-08-19

A catalogue for a game nothing else carries, and a sweep that stops crying wolf.

**No schema migration** — a clean drop-in on 0.10.1.

### Added

- **Palworld cards can be searched, imaged and named at intake.** No marketplace
  catalogue carries the game — it launched on 2026-07-30 and TCGPlayer has opened no
  category, so tcgcsv has nothing to mirror and CardTrader does not list it — so this
  reads Bushiroad's own card database instead. Names, sets, collector numbers and card
  images.

  **No prices**: a publisher's database has no market, so Palworld singles cannot be
  repriced until a marketplace carries the game. And because Bushiroad publish no
  TCGPlayer id, a card taken in this way will not merge with a future tcgcsv one on its
  own — so prefer searching at intake over ingesting whole sets, and only the cards you
  actually stock will need reconciling later.

### Fixed

- **The repricing sweep no longer reports a source that missed as a problem.** The
  sources are a fallback chain, so tcgcsv not covering a set is ordinary — and five red
  lines about sets it could not name were all cards Scryfall priced a moment later. Only
  items that no source could price are reported now, with the reason and a count.

  The underlying cause is untouched and worth knowing: a Magic card taken in through
  Scryfall keeps Scryfall's set spelling, and tcgcsv spells the same set differently
  (`FINAL FANTASY`, `Universes Beyond: Doctor Who`). Those cards are still priced, by
  Scryfall.

### Documentation

- The connector roadmap gains a **Catalogue gaps to re-check** section, and
  `docs/CATALOG_DUPLICATES.md` specs why the same card sometimes appears twice — two
  sources only merge where they share an id — and what to build about it.

## [0.10.1] — 2026-08-17

Where the next step is, on the two screens that make you look for it.

**No schema migration** — a clean drop-in on 0.10.0.

### Changed

- **Apply sits above the table, with the selection controls.** It was below, which is fine
  for five rows and unusable for fifty: back-filling 462 listings meant scrolling the whole
  table to reach the button and scrolling back, for every batch. The confirmation now
  expands in place in that same row, so saying yes does not move anything either. Both the
  listing-rule back-fill and the image re-push get it.
- **The push-failure alert links to the item it is about.** "This allocation has no Shopify
  variant id yet" could not be acted on without knowing which card. The flag records the
  item behind its latest failure, and refreshes it as the alert's own text refreshes — so
  the link always names the failure the text is describing.
- **The drift alert links to the channel's reconciliation panel**, where drift is compared
  and corrected. Only the nightly sweep's drift: a sale against an unmapped listing shares
  the same alert kind but is fixed by linking the listing, not by reconciling, and it
  already carries its own link.

### Fixed

- The API no longer ships its compiled test files in the container image — 39 of them in
  0.10.0. Harmless but dead weight, and the rule was already written down for every other
  package.

### Dependencies

- eslint, `@nestjs/*`, `@node-rs/argon2`, bullmq, fastify and `unplugin-swc` to their
  latest minor or patch. No open security advisories.

## [0.10.0] — 2026-08-16

Catching up on what the rules and the sellout policy could not reach, and a browser you can
narrow to one set.

**Contains a schema migration** — the first since 0.8.0. Two, in fact: `sellout_scope` on
channels, and `reactivate_on_restock` plus `sellout_drafted_at` for the restock path. Both
are additive with safe defaults and are applied automatically on start, so the upgrade is a
drop-in; **every existing channel keeps exactly the behaviour it had.**

### Added

- **Apply a channel's listing rules to listings that already exist.** A rule written after
  a product was created never reached it, and on a tag-driven store an untagged product is
  in no collection at all — present in the admin, invisible in the shop. The channel card
  can now back-fill both tags and custom fields over selected listings, in batches, with a
  preview of what each one would gain.
  - Tags are **added**, never removed: one applied by hand survives, and a re-run is free.
  - A custom field is **only ever filled in where the listing has none**. It holds a single
    value, so writing it is always a replacement, and a rule firing on the game cannot know
    you hand-picked something else for one card.
  - A product category is applied only where the product has none, which is what lets a
    conditional custom field be set at all.
- **Suggested custom-field rules**, the way tag rules have been suggested since 0.6.0.
  Matched against the store's own entries by their labels, and refusing whenever more than
  one could be meant.
- **A nightly sweep for sold-out listings**, `SELLOUT_CRON` (04:00), plus a "Draft sold-out
  listings now" button. The existing policy only fired when a quantity push happened, so it
  reached nothing that sold out before the channel opted in, and nothing whose stock reached
  zero by another route.
- **What the sold-out policy applies to is now a per-channel setting** — singles only (the
  default, unchanged) or everything. Sealed product is restocked far more often than a given
  card, so hiding a booster box that will be back next week is churn for nothing.
- **Publish a listing again when its stock returns**, opt-in and off by default. Only ever a
  listing the hub unpublished itself: no platform can say who drafted a product, so the hub
  records its own, and anything drafted by hand stays drafted.
- **A set filter on the inventory browser**, beside the game filter and enabled once a game
  is chosen. Counts come from what is actually held, so no option can return nothing.
- **The repricing review links to the market it is quoting.** A proposal says the market is
  $24.99; the next question is always "is it?", and answering it meant finding the card by
  hand.

### Changed

- The reprice-review alert kind is now accepted by the alert filter, so filtering the
  Activity inbox to it no longer fails.
- Changing the game on the inventory browser clears the set filter with it. A set belongs to
  one game, and one carried across would match nothing — which reads as a broken page rather
  than as a filter working.

## [0.9.2] — 2026-08-15

A channel card you can take in at a glance, and an instance that says what it is running.

**No schema migration** — a clean drop-in upgrade.

### Added

- **The version, on Settings.** Deployment info leads with what the server is actually
  running, so "did the stack update?" is a glance rather than a guess.
- **The reprice-review alert links to the repricing panel.** The alert already named the
  destination; now it takes you there.

### Changed

- **Channel sub-sections fold.** New listings, Listing images, Repricing and
  Reconciliation are collapsed by default, so a card with a large rule set no longer
  buries everything under it. Manual sync stays open on file-based channels, where the
  round trip is the point of the card. A folded section still reports its state — how many
  rules are set and whether auto-listing is on, whether repricing is on and how many price
  changes await review, whether reconciliation auto-corrects.
- Links into a channel card now open whatever they land inside, so a deep link no longer
  depends on which sections happened to be folded.

## [0.9.1] — 2026-08-13

A sale for an unlinked listing can now be fixed from the alert that reports it.

**No schema migration** — a clean drop-in upgrade.

### Added

- **Link one listing manually** (on Match listings). Proposals can only offer what
  resembles a catalogue name, one page of enumeration at a time — so a listing whose
  title matches nothing had no path to a link. The new panel takes the platform id,
  a search of the local catalogue, and your pick of condition/printing/language; the
  server re-verifies the pick exactly as it does a proposed one, and linking still
  credits no stock.
- **The unmapped-sale alert closes its own loop.** It now carries "Link to inventory →",
  landing on the match screen with the listing id prefilled and the panel open.

## [0.9.0] — 2026-08-12

The hub tells you when something needs you. Alerts can reach your email inbox and your log
pipeline, the screens that raise them link straight to the thing they are about, and the
settings and channels pages fold away what you are not working on.

**No schema migration** — a clean drop-in upgrade from 0.8.0.

### Added

- **Email alerts** (Settings → Email alerts). Each new alert at or above a severity
  threshold you pick is emailed over SMTP, and an open alert that _worsens_ is emailed
  again, saying what it was before. Repeats of an open alert are deliberately silent — an
  inbox that hears every occurrence filters the sender; the Activity page keeps the count.
  The password is stored encrypted and never shown again; a test button reports what the
  server actually said. Works with any SMTP provider, including Cloudflare Email Sending
  (port 465, implicit TLS, username `api_token`).
- **Remote syslog** (Settings → Remote syslog). Every alert and completed sync attempt is
  shipped to a collector as RFC 5424 messages with JSON bodies — the Activity page as a
  log stream, over UDP or TCP. Fire-and-forget: a dead collector can never fail the write
  it describes. Container logs are a separate stream; Docker's own syslog logging driver
  covers those with no hub involvement.
- **Alerts link to what they are about.** An unmapped-listing alert resolves the listing
  it names and links to it — by product title, in Shopify admin, and on the storefront
  when published. Channel names on alerts and log rows link to that channel's card.
- **Market price on the item page.** The stored per-printing market figures sit beside
  On hand / Reserved / Pool, with was/now when the figure moved. Filled by the repricing
  sweep, so an unlisted item shows none until it is allocated and swept.
- **Repricing: in-stock-only.** A per-channel toggle so the sweep skips items with
  nothing on hand (oversold-negative counts as out of stock). Market figures are still
  recorded for skipped items; a stale proposal clears when its item sells out.
- **Themes.** Four built-in palettes (Hub blue, Emerald, Violet, Sunset) under
  Settings → Appearance, applied live, each with dark and light variants. Remembered per
  browser, so every person keeps their own. Warnings stay the colour warnings are.

### Changed

- **Settings and channels fold away what you are not working on.** SSO, Email alerts,
  Remote syslog and Clear catalog collapse (closed by default) with their on/off state
  coloured in the closed row; Navigation and Users collapse but start open; Clear catalog
  moved to the very bottom, below Users. Every channel card collapses too, starting open.
- Deployment facts read plainly: "Local login", "Enabled"/"Disabled" for password login,
  and a coloured query-console state.
- Dependencies: the weekly minor/patch group taken (fastify 5.11.3, jose 6.2.8 among
  them); the ioredis 6 and react-table 9 majors assessed and deliberately deferred.

## [0.8.0] — 2026-08-11

Prices follow the market. Current market figures are pulled at least daily for everything
the ledger has allocated, and each channel turns them into asking prices under rules you
set once — automatically for small moves, by your confirmation for big ones.

**Contains a schema migration** (two new tables and one column). The container applies it
automatically at start; the daily sweep schedules itself on first boot (`REPRICE_CRON`,
default 03:30).

### Added

- **Daily market prices.** A scheduled sweep fetches current figures from the catalogue
  sources that publish them (tcgcsv and Scryfall; CardTrader's catalogue carries none) for
  every allocated item, **per printing** — a foil is priced off the foil's market, never
  the plain printing's by fallback — and records them with the previous figure kept, so a
  change reads as was/now.
- **Repricing rules, per channel.** Percent of market per condition (a condition you have
  not declared is **never** repriced — the hub does not invent multipliers), optional
  rounding to .99, a price floor, and a churn guard for sub-cent noise. Applied prices go
  out through the normal push path and land in the sync log.
- **Auto-apply under your threshold, review above it.** `autoApplyMaxPct` is the line:
  moves within it apply on the sweep; bigger ones become proposals on the channel card —
  current → proposed with the market figure and the arithmetic — with Apply and Dismiss
  per row, and an info alert while any wait. No threshold set means everything reviews. A
  dismissal is deliberately not remembered: the next sweep re-proposes what the market
  still says.
- **Sweep now.** The same code as the nightly run, from the channel card, reporting what
  it checked, recorded, applied and queued.

### Changed

- `CatalogCandidate` gains `pricesByPrinting`; the tcgcsv and Scryfall sources fill it.
  Existing consumers of the scalar `marketPrice` are unchanged.

## [0.7.0] — 2026-08-10

The storefront stays true to the shelf. A sold-out single can now unpublish itself, an
outdated product photo can be replaced in bulk, an item links to its pages on the sites
that know it — including your own store — and a Japanese-language copy can finally be
said to be one at intake.

**Contains a schema migration** (one boolean column on channels — the first since
0.4.0). The container applies it automatically at start; nothing manual.

### Added

- **Draft sold-out singles** (opt-in per channel). When a single's advertised quantity is
  pushed to zero, its product is unpublished — but only if the platform itself shows the
  _whole_ product out of stock, so a sibling condition with copies (or stock at a location
  the hub does not manage) keeps it live. Sealed products are never touched. One direction
  only: restocking never re-publishes automatically — nothing should become buyable
  because a background job ran, so you publish it yourself, as with any draft.
- **Re-push catalogue images** to listings the hub already drives, from the channel card:
  pick linked singles, confirm, and each product's photos are replaced with the
  catalogue's current image (add first, delete after, so a product never sits imageless).
  Exists because the catalogue upgraded from thumbnails to full resolution after many
  listings were created. Sealed listings are never offered — their photos are yours.
- **An item links to its pages elsewhere.** External ids on the intake card view and the
  item detail page are now links — TCGplayer, Scryfall, CardTrader — and a listed item
  links to its live page on _your_ storefront (Shopify's own URL, never a constructed
  guess; a draft shows only its admin page) plus the Shopify admin.
- **A language picker at intake**, beside condition and printing. A Japanese-language copy
  of a catalogued card is the same product with `language JA` — the model always supported
  it; the form finally asks. This is what makes Japanese One Piece copies expressible.

### Changed

- The connector contract gains `listing.image` (replace a listing's image),
  `listing.url` (where a listing lives, as URLs) and `listing.status` (publish/unpublish,
  with a platform-side sold-out guard). Existing connectors are unaffected.

## [0.6.1] — 2026-08-09

Two fixes from the first production deployment, both found live. No schema change.

### Fixed

- **The app was a blank white page over plain HTTP on a LAN address.** The API's
  Content-Security-Policy carried helmet's default `upgrade-insecure-requests`, which
  browsers exempt on localhost but honour everywhere else — so the first deployment reached
  at `http://192.168.x.x` had its scripts force-upgraded to https against a server speaking
  http, and nothing rendered. The directive is removed; the CSP is `'self'`-only, so an
  https deployment loses nothing.
- **A created product's category is normalised to a taxonomy GID.** A category stored as the
  bare handle a metafield constraint yields (`ae-2-2-3-2`) was sent to `productCreate`
  verbatim and rejected as an invalid global id, failing the whole creation. Both spellings
  now work.

## [0.6.0] — 2026-08-08

Listing rules grow up. Where a created product used to get only its tags and category from a
channel's rules, it now gets its **vendor**, its **custom fields** and its **sales channels**
the same way — mapped once from facts the ledger already holds, never guessed. Card images
pushed to a storefront are sharper, and the inventory list is easier to drive. No schema
change: a clean upgrade from 0.5.x.

### Added

- **Vendor by rule.** A channel can set a product's vendor from its game (or set, name or
  kind), not just one value for the whole channel — so a store whose publishers differ by game
  (Pokémon vs. Bandai vs. Wizards) comes out right in a mixed batch. The first matching rule
  wins; a flat default covers the rest.
- **Custom fields by rule.** The metafield counterpart of tag rules: `custom.game` follows the
  game, `custom.set` follows the set, each value one **you** picked from the store's own
  vocabulary. A mixed batch gets the right metaobject per card.
- **Publish to sales channels on creation.** A channel can declare which sales channels every
  product it creates is published to (read back from the platform, chosen by you). On Shopify
  this needs the `read_publications` and `write_publications` scopes, and it only ever touches
  a **newly created** product — adding a variant to a product you already curated never
  restamps its channels. A draft stays invisible until you make it active; this only decides
  where it appears then.
- **Higher-resolution catalogue images** from all three sources — Scryfall's `large` over
  `normal`, tcgcsv's full-size over the `_200w` thumbnail, CardTrader's full image over the
  `preview_` crop — so a created product's image is sharper.
- **An editable On Hand column** on the inventory list: type a number, and stage the change;
  stage several rows and apply them together behind a confirmation, through the same path the
  reconciliation control uses. The "in stock only" filter is now remembered across sessions.

### Changed

- **The connector contract gains `listing.publications`** (read the channel's sales channels)
  and `CreateListingRequest.publications`. Existing connectors are unaffected — a connector
  that does not declare it simply is not asked to publish.

No migration. The four migrations are unchanged since 0.4.0.

## [0.5.0] — 2026-08-07

Wider catalogue reach, and a reconciliation report you can act on. CardTrader joins as a
third catalogue source — the first that needs a credential — and its products converge on
the catalogue you already hold rather than duplicating it. The nightly sweep's report now
names each product instead of showing a bare platform id, and where the channel is the one
that is right, you can correct the ledger from the row. No schema change: a clean upgrade
from 0.4.x.

### Added

- **CardTrader as a catalogue source.** Pull-only (no selling yet), behind an API token set
  on the catalogue screen. Its blueprints publish TCGPlayer, Scryfall and Cardmarket ids at
  high coverage across every game, so an ingest converges on existing catalogue items through
  their shared ids **by design** rather than by the luck of two sources agreeing. The first
  catalogue source that needs authentication; credentials are stored in the same encrypted,
  ref-bound store channel secrets use.
- **The reconciliation report names each listing** — product, set and condition — rather than
  identifying a difference only by its platform id (a Shopify `gid://…` says nothing about
  what the product is). The id stays, de-emphasised.
- **Correct the ledger from a reconciliation difference.** Where the channel is the side that
  is right, a quantity difference offers a field — defaulted to the channel's figure, so the
  common case is one click — that sets the item's on-hand and records a `reconcile` stock
  movement. Operator-initiated per row, never automatic; a pooled item then pushes the
  corrected number to its channels through the normal path.
- **A market price when you add a card**, seeding the listing's price from the catalogue at
  intake — a per-_product_ starting point, not an answer.
- **A split catalogue is reported, with a way back.** When two sources with no id in common
  create two items for one real product, the catalogue surfaces the split and offers a merge
  that moves the loser's SKUs and ids onto the winner — refused, with the rows named, if a
  duplicate holds stock or history.
- **Single sign-on is configurable from Settings**, no restart. The catalogue screen groups
  sets by game and can take every listed set in one ingest, and an admin can clear the local
  catalogue (only items no SKU was ever built on) from Settings.
- **A tag rule that matches an item's kind** — single, sealed or other — so singles can be
  tagged as singles.

### Changed

- **`bullmq` to 6.** Its legacy repeatable-jobs API was removed; the nightly reconciliation
  sweep now uses a **job scheduler**. A repeatable registered by a 0.4.x build lives under
  Redis keys v6 cannot see, so the first sweep after upgrade may run once from the old
  schedule before it self-clears — harmless, because the sweep is idempotent. To avoid even
  that, delete the `bull:reconcile:repeat:*` keys before deploying.
- **Catalogue ingest no longer overwrites a name or set another source has already set** — a
  refresh now only fills a blank field. Adding a second ingesting source (CardTrader) would
  otherwise silently re-spell the catalogue in the new source's conventions.
- **`vitest` to 4** and **`eslint-config-prettier` to 10** (development tooling only).
- A role claim from an identity provider that maps to nothing now **says why** — claim
  absent, empty, or unmapped — instead of quietly seating the user as a viewer.

### Fixed

- **Two dependency security advisories**, both refreshed onto patched versions: `fast-uri`
  (backslash host confusion — reachable through Fastify's JSON tooling, though the one
  host-based check here was already safe) and `brace-expansion` (denial of service via
  unbounded expansion — build-time only).

### Notes

- **No schema migration** — a clean upgrade from 0.4.x.
- CardTrader is the only new thing that needs configuring, and only to use it; the two
  bundled catalogue sources are unchanged.

## [0.4.0] — 2026-08-03

The release that makes the daily loop usable: **add a card and put it on the storefront in
one action**, with the channel deciding its tags from rules you set once. It also carries a
fix for a defect that has been in every published image since 0.1.0 — outbound sync stopped
after the first push per item, silently.

### Fixed

- **An allocation pushed to a channel once and then never again.** The outbound queue reuses
  one job id per allocation and operation so a burst of edits collapses into a single job.
  BullMQ enforces that by refusing a job id it already holds — **including one in the
  completed set**, which was retained 500 deep. So the first successful push permanently
  poisoned that allocation's id: every later change was accepted, logged as queued, and
  discarded. There was no error, no failed job and nothing in the alert inbox; the symptom is
  a storefront that syncs once and then quietly goes stale. Present since 0.1.0. **If you run
  any earlier version, this is the upgrade that matters.**
- **The dev-mode toggle changed nothing in the navigation**, because two components each held
  their own copy of the preference and the browser's `storage` event does not fire in the tab
  that caused it.
- Two places caught an error, threw a new one and dropped the original — OIDC discovery,
  where a DNS or TLS failure's detail is all an operator has, and the Shopify category hint.
  Both attach `cause` now.

### Added

- **Take stock in and list it in one step.** `POST /channels/:id/listings/intake`, and a
  "List on" choice on the intake screen. The intake stands even if the listing fails: stock
  on the shelf is a fact, whether a storefront accepted a draft is not.
- **Tag rules per channel.** A created product's tags are decided by rules you set once —
  _game is Pokemon → `Pokémon`_, _set is `ME02: Phantasmal Flames` → `ME02 Phantasmal
Flames`_, _name contains `Elite Trainer Box` → `Elite Trainer Box`_. This replaces a flat
  list per channel, which could only ever be right for a single-game, single-set batch. **The
  hub still never derives a tag**: every value is one you picked from the store's own
  vocabulary, and the rule only says which cards it applies to. Unmapped sets are _suggested_
  from the store's real tag list, and only when exactly one candidate matches — a set the
  store spells two ways produces no suggestion.
- **`autoListNewStock`**, per channel, refused until the channel has been told what a created
  product should carry. Automatic creation with nothing declared would put untagged drafts on
  a storefront at the speed of intake, and on a tag-driven store an untagged product is in no
  collection.
- **User administration** — list, create local accounts, assign roles, activate, reset
  passwords, delete. Two things are refused rather than warned about, because there is no
  undo: you cannot demote, deactivate or delete **yourself**, and the **last active admin** is
  untouchable by anyone.
- **A settings page**, reached from a new account menu, reporting what the deployment is
  running read-only, plus a developer-mode toggle that surfaces the screens normally reached
  from a channel.
- **Click a card's art at intake to see it large** — with the intake form beside it, so
  condition and printing are entered while the picture is still in view. Resolution is the
  point: the stored images are 200px wide, so a higher-resolution variant is substituted
  where the source publishes one, falling back to the stored URL if it does not resolve.
- **An "in stock only" filter** on the inventory browser. Greater than zero, not non-zero: a
  channel may report a negative available quantity for oversold stock.

### Changed

- The allocation editor names the **channel** rather than printing its UUID, shows the price
  with its currency, says whether a listing is attached, and picks a channel from a dropdown
  instead of asking you to type an id that appeared nowhere in the UI. `fixed` and `pooled`
  move behind an "advanced" disclosure, phrased as what they do to the number a customer sees.
- `fastify` to 5.11, pinned through `pnpm.overrides` — without it two copies resolve and the
  plugin types stop matching. `eslint` to 10, `jose` to 6.2.7, and `@types/node` aligned to
  the **24** line, matching the Node the image actually runs rather than the newest published.

### Notes

- **One migration**, adding two columns to `channel_instances` for the listing defaults.
  Dialect-neutral and validated against all three targets.
- Nothing here lists anything on a marketplace on its own. `autoListNewStock` is off by
  default and cannot be switched on until the channel has been configured.

## [0.3.0] — 2026-08-02

The release that lets the hub **put a card on a storefront the store does not carry yet**.
0.2.0 could link the hub to listings that already existed; until now, a card the shop had
never sold had to be created by hand in the Shopify admin before anything here could touch
it. That path is now built end to end and has been run against a real store — selection,
variant grouping, an identifier that survives a rebuild, the store's own tags and custom
fields, and the product category those fields turn out to require.

Also: the local catalogue became real rather than a fetch-on-demand prototype, a real
identity provider signed a user in for the first time, and the UI got its first session of
actual use, which found five defects that reading the markup never would.

### Added

- **Listing creation.** `POST /channels/:id/listings` and a `/list` screen: pick ledger
  items the channel does not carry and create them there. **Selected, never automatic** — a
  1,333-row import must not become 1,333 storefront products, so this is reachable from
  nothing else, has no "select all", and a run over 50 items is refused rather than
  truncated. Products are created as **drafts**; creation sets no quantity, so stock still
  arrives by the ordinary push path and there is exactly one route from the ledger to a
  platform's numbers. A second condition of a card already listed becomes a **variant** of
  it, grouped by catalogue item.
- **`listing.create`** capability and a Shopify implementation. Distinct from `listing.push`,
  which syncs a listing that exists and carries no title, image or vendor with which to
  invent one; here the content is an input the operator supplies. Idempotent on the SKU, so a
  failure after the platform call is recoverable rather than a duplicate product.
- **A composite hub SKU code**, and a `hub-sku` match reason ranked `certain`.
  `tcgcsv:662182:NM:1ST_EDITION_HOLOFOIL:EN` — source, id, condition, printing, language —
  written into the channel's seller-SKU field. 0.2.0 wrote a bare product id there, which is
  right for sealed product and wrong for singles: a card in Near Mint and the same card
  Damaged share it, so an exact-match test would have equated them. One format for both,
  parsed strictly because it is read back off other people's listings.
- **`listing.tags`** and **`listing.metafields`** capabilities, so a created product carries
  the store's own vocabulary. Neither value is ever derived: catalogue names are not a
  store's tags (`Pokemon` against `Pokémon`, `Magic` against `Magic: The Gathering`), and on
  Shopify a custom field's value is a metaobject reference that means nothing outside that
  one shop. The operator picks; the hub applies verbatim. A field the connector cannot read
  is reported as **unavailable with a reason** rather than as an empty list, because a
  missing scope and a store with no entries otherwise look identical.
- **Bulk catalogue ingest**, and a local catalogue that is read first. `listSets` and
  `fetchSet` are new optional `CatalogSource` methods — declared together or not at all —
  with `GET /catalog/local/sets`, `GET /catalog/local/search` and a `/catalog` screen for
  browsing and running an ingest. Matching now draws candidates from the local catalogue
  where a set has been ingested and falls back to the source where it has not, which is
  worth most exactly where a remote source is least willing to help: a proposal run needs a
  whole set at once. Prices are deliberately **not** stored — identity is durable, prices are
  not.
- **`OIDC_ALLOWED_ENDPOINT_ORIGINS`**, naming extra origins an issuer's endpoints may live
  on. Empty by default and most providers need it empty; Google needs it because its token
  and JWKS endpoints are not on `accounts.google.com`.
- Inventory browsing gained **rows per page**, a **channel filter** including "on no
  channel" — the question behind "what have I not listed yet" — a **game filter** with
  counts from what is actually held, and optional card art.

### Fixed

- **A `name-partial` tie could swamp a whole set.** Containment fires in either direction, so
  a card literally named "Winterspell" was contained by every sealed listing in the
  Winterspell set and tied with the correct product on all of them — every proposal came back
  ambiguous. Candidates now carry how much of the name matched and sort by it. This is not a
  loosening of the never-resolve-a-tie rule: names of equal length still tie exactly, so two
  reprints behave as before.
- **Creating a product with custom fields failed with a message naming neither the field nor
  the cause.** Almost every metafield definition on a real store is _conditional_ — restricted
  to a product category — and a newly created product has none, so it satisfies no constraint
  at all. Definitions now report the categories they require, creation carries the answer, and
  the screen only asks when the chosen fields do not agree on one.
- **A form laid its controls out one per line.** A bare `form { flex-direction: column }` was
  overriding the shared filter bar, so identical markup in a `<form>` and a `<div>` looked
  unrelated for no visible reason.
- **Two-line table cells ran together** — "151 Booster BundleSV: Scarlet & Violet 151" — on the
  match, catalogue and listing screens. They had only ever stacked by accident, inside a
  container that happened to be a flex column.
- **The intake screen's Game field never rendered**, so tcgcsv — which refuses to search
  without a game — could not be given one, and every intake search reported it unavailable.
- **A drifted CSRF cookie was unrecoverable.** It was issued once at login, so a browser
  holding one from an earlier session failed every mutation with 403 while every read
  succeeded. `/auth/me` now re-issues it, so a reload repairs it.
- **The item detail page never said what the item was**, returning allocations and quantities
  and no identity.

### Changed

- `zod` to 4. Its single consumer is the boot-time config validator, which had no tests at
  all; those were written first, against the old version, then the upgrade ran. Three
  environment variables are booleans derived from strings and two of them fail _towards less
  safety_ if that coercion degrades.
- OIDC endpoint pinning is now an allow-list rather than an absolute same-origin rule. The
  property that mattered survives — the operator decides which hosts may receive the client
  secret, not the discovery document.

### Notes

- **No schema changes.** The four migrations are unchanged since 0.1.0, so upgrading applies
  nothing.
- **The SKU write is still opt-in and still overwrites.** If you used 0.2.0's `listing.sku`,
  those listings carry a bare product id; re-running a confirmation with the option set
  replaces them with the composite code. Back up the field first — it may mean something to
  its owner.
- **`read_metaobjects` is a new Shopify scope**, needed only for `listing.metafields`. Without
  it Shopify answers `null` with no error, which is why an unreadable field reports why rather
  than looking empty. Granting a new scope needs the app **reinstalled**, not merely released.

## [0.2.0] — 2026-07-30

The release that makes an **existing storefront usable**. Until now the only route from a
populated Shopify store into the ledger was reading a variant id out of the admin and
typing it onto an allocation, one item at a time — and a bug meant even that was
impossible. Adds a catalogue source covering far more than Magic, and fixes a container
defect present in every published image so far.

### Fixed

- **The published 0.1.0 and 0.1.1 images cannot start without reaching npmjs.org.** The
  entrypoint ran migrations through `pnpm`, which is not in the runtime image — the stage
  inherits corepack's shim but none of the pnpm the build stages downloaded, so corepack
  fetched it from the public registry at **every container start**. It fails as a hang, not
  an error: the container sits in `starting`, goes unhealthy and never serves a request,
  with one "Corepack is about to download" line as the only clue. An air-gapped or
  egress-filtered host could never have started either image. The CLI is now invoked
  through its own bin symlink. **If you run 0.1.x behind a proxy or firewall, this is the
  upgrade that matters.**
- **`ChannelAllocation.externalListingId` could not be set by anything.** Its only writer
  was the outbound worker, from `pushListing`'s result — and Shopify's `pushListing`
  refuses to run without one. For an operator with an existing storefront the field could
  never be populated and every push failed forever. `AllocationWrite` now carries it, where
  absent means "leave alone" and explicit null detaches a link without destroying the
  allocation.
- **A correctly configured Shopify channel was told it was not connected.** A channel with
  only `clientSecret` was labelled "still needs: webhookSecret" permanently and in error
  styling, sending operators to hunt in the Dev Dashboard for a credential Shopify does not
  issue. Shopify signs an app's webhooks with its client secret, and that fallback is the
  proven path.
- **A second listing could silently steal another's link.** Confirming a match for a
  listing that resolved to an inventory item the channel already drove _moved_ the existing
  allocation instead of adding one, silently detaching the first listing while still
  reporting it as linked. Now refused, naming the listing that already holds the item.

### Added

- **Match proposals** — a `/match` screen that reads what a channel already sells and
  proposes links to the catalogue, set at a time. Evidence is ranked and every proposal
  carries its reason: an exact platform id or barcode is `certain`, an embedded id or a
  name-plus-set agreement is `probable`, a bare name is `possible`. **Nothing is ever
  applied**; a tie is reported as ambiguous with both candidates listed, never resolved by
  picking one. Only `certain` is offered for bulk acceptance.
- **`listing.enumerate`** capability and a Shopify implementation, for asking a channel
  what it is selling that the hub has never heard of. Distinct from `reconcile`, which can
  only answer questions about ids already held. It deliberately does not affect `syncMode`.
- **`listing.sku`** capability, writing the catalogue id into the channel's own seller-SKU
  field so a rebuilt hub can re-derive every link from the platform. **Opt-in, off by
  default, and destructive** where that field is already in use — it overwrites, the UI
  says so at the point of decision, and requesting it on a connector that cannot do it is
  an error rather than a silent no-op.
- **`packages/catalog-tcgcsv`** — TCGPlayer's product catalogue via tcgcsv.com, covering
  the 90 categories it publishes. Scryfall covers Magic and nothing else; a real card-shop
  inventory spans One Piece, Lorcana, Flesh & Blood, Union Arena, Gundam and sealed
  supplies. Marked a prototype: it fetches set files on demand rather than ingesting in
  bulk, and refuses an un-narrowed search instead of walking the catalogue.
- **`Connector.optionalSecretFields`**, so a connector can say a credential is only needed
  for the unusual case. Additive — unmarked fields stay required.

### Notes

- No schema changes: the four migrations are unchanged since 0.1.0, so upgrading applies
  nothing.
- Prices from tcgcsv are per product and printing, **never per condition** — it does not
  publish the SKU tier. Treat them as a market reference, not a price feed for listings.
- Nothing in this release writes to a marketplace on its own. Matching creates links and
  credits no stock; the SKU write is the one outbound call and is off unless asked for.

## [0.1.1] — 2026-07-29

A dependency-only security release. It clears every advisory that was present in the 0.1.0
image, and changes no behaviour.

**None of these was reachable in 0.1.0**, as far as could be determined — see below. If you
are running 0.1.0 you should still upgrade, but you are not being asked to treat it as an
incident.

### Security

The 18 alerts are nine distinct advisories. Four of them affect packages that are in the
runtime image:

| Package           | Severity | Issue                                      | 0.1.0 | 0.1.1  |
| ----------------- | -------- | ------------------------------------------ | ----- | ------ |
| `@fastify/static` | high     | Route guard bypass via path traversal      | 9.3.0 | 10.1.2 |
| `@fastify/static` | medium   | Authorization bypass, non-canonical paths  | 9.3.0 | 10.1.2 |
| `find-my-way`     | high     | HTTP/2 denial of service                   | 9.6.0 | 9.7.0  |
| `js-yaml`         | high     | Exponential parse time → denial of service | 5.2.1 | 5.2.2  |

Each states a precondition, and none of them held. The `@fastify/static` high needs a route
guard or middleware in front of the files being served — its own advisory gives the
workaround as "do not use route-based middlewares or guards to protect files served by
`@fastify/static`", which is a description of what this application already did; the SPA
bundle is public by design and nothing guards it. The medium needs `allowedPath`, which is
never passed. `find-my-way`'s needs a Node HTTP/2 server, and there is none. `js-yaml`'s
needs `load()` or `loadAll()` on untrusted input, and the only caller in the tree is
`@nestjs/swagger`, which uses `dump()`.

Checked as well as reasoned about: eight attempts to escape the served directory and ten
non-canonical spellings of a guarded route behave identically on 9.3.0 and 10.1.2, with no
file outside the web root readable and no guard bypassed on either.

The remaining five advisories — three `vite`, one `esbuild`, and one `vitest` critical (the
Vitest UI server can read and execute arbitrary files, reported against eight manifests) —
are build- and test-time only. The runtime stage of the image installs with `--prod`, so none
of the three packages is in it. All five are resolved by moving to vitest 3.2.6, which brings
vite 6.4.3 with it.

### Changed

- `@fastify/static` to `^10.1.2`. This leaves an unmet peer dependency:
  `@nestjs/platform-fastify` 11.1.28 asks for `^8 || ^9` and no 11.x accepts `^10`. It is a
  warning rather than a failure, and static asset serving is now covered by a test that
  fetches the real bundle, because `useStaticAssets` resolves the plugin at runtime where no
  static check reaches it.
- `find-my-way` and the `js-yaml` 5.x line are pinned through `pnpm.overrides`, because
  `@nestjs/platform-fastify` and `@nestjs/swagger` depend on the vulnerable versions
  **exactly** and both parents are already current. Remove the overrides once they catch up.
- `vitest` to `^3.2.6` across the workspace, including the connector SDK's optional peer
  range.

### Fixed

- `prettier --check .` no longer checks `pnpm-lock.yaml`. There was no `.prettierignore`, so
  a generated file was being style-checked; the committed lockfile satisfied Prettier by
  luck, and anything that regenerated it failed CI on a file no human wrote.

## [0.1.0] — 2026-07-29

First release. All five delivery phases are built, and the Shopify and TCGPlayer paths are
verified against real accounts rather than only against mocks.

### Inventory

- A central ledger with `fixed` (exclusive slice) and `pooled` (shared, optionally capped)
  allocation per channel, mixable on the same SKU. Listed quantity for a pooled channel is
  computed, never stored as truth.
- The invariant `quantityOnHand ≥ Σ(fixed) + reserveQuantity ≥ 0` is enforced in a single
  `InventoryService` under optimistic concurrency, so two channels cannot both claim the
  last unit. Retries use exponential backoff with full jitter — without jitter, contending
  writers livelock.
- Scryfall-backed catalogue search and an intake flow.

### Channels

- **Shopify** — continuous sync: push, quantity, price, delist, order webhooks and live
  state for reconciliation. Authenticates with the OAuth client-credentials grant against
  Admin API `2026-07`.
- **TCGPlayer** — file-based (CSV), because their developer programme is closed to new
  applicants. See [ADR 0002](docs/adr/0002-tcgplayer-without-an-api.md). Imports pricing
  and pull-sheet exports; exports a price file that is safe to re-upload.
- A connector SDK with contract tests that a conforming connector must pass, doubling as
  the specification for community connectors.

### Sync

- Webhook ingress verifies the signature, persists the raw event and enqueues — no work
  inline. Redeliveries are deduplicated by a hash of the body.
- BullMQ workers carry _what_ changed, never the value, so a retry landing after a newer
  change writes current state and a burst collapses to one job.
- Nightly reconciliation plus on-demand `POST /channels/:id/reconcile`. Auto-correction is
  per channel, off by default, and only ever pushes the hub's numbers outward.
- An alert inbox ordered by urgency. Persistent conditions are one refreshed flag with an
  occurrence count rather than one row per event.

### Operations

- Single multi-arch (amd64/arm64) image; `docker compose up -d` brings up app, Postgres and
  Redis, applying migrations on boot.
- Local accounts, or any OpenID Connect provider (authorization code + PKCE). ID token
  verification is delegated to `jose` with an explicit algorithm allow-list. Break-glass
  local login stays enabled by default so a mistyped redirect URI cannot lock you out.
- RBAC: `admin`, `editor`, `viewer`, enforced by guards on every route.
- Channel credentials are AES-256-GCM encrypted with the credential ref bound in as
  additional authenticated data, so ciphertext cannot be moved between channels.
- Optional read-only SQL console: off by default, admin-only, Postgres-only, behind both a
  `SELECT`-only role and a `READ ONLY` transaction.

### Known limitations

- **MySQL and SQLite are not supported.** The schema is dialect-neutral and CI validates it
  against all three, but only Postgres has a migration history.
- **No real identity provider has completed an OIDC login.** The flow is tested end to end
  against a fake issuer with real RSA keys, including forged-token cases.
- **TCGPlayer quantity sync does not exist.** Their CSV can express a quantity delta but
  never an absolute, and a delta is not safe to re-upload, so the export carries price only
  and quantity drift is reported instead.
- **A wrong credential is not distinguishable from a transient failure** in the alert
  inbox; both surface as `sync_failure`.

[0.5.0]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.5.0
[0.4.0]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.4.0
[0.3.0]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.3.0
[0.2.0]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.2.0
[0.1.1]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.1.1
[0.1.0]: https://github.com/CollectorsCampus/multi-channel-inventory-hub/releases/tag/v0.1.0
