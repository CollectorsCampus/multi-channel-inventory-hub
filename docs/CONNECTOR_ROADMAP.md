# Connector roadmap — marketplaces to research

Candidate channels, and what needs establishing before any of them is worth building.

**Sections dated "researched &lt;date&gt;" have been checked against the platforms' own
documentation. Everything else is prior knowledge** current to roughly mid-2026, recorded so
research starts from a position rather than a blank page — a claim to check, not a fact to
build on.

Even the researched sections stop at documentation. **No credential has been obtained and no
call made** for any candidate here. That distinction is the whole of ADR 0002: TCGPlayer's
API is thoroughly documented and completely unobtainable. Read "self-serve" below as "the
documentation says self-serve".

## Establish the access model first — always

Two of this project's largest course corrections were platforms moving their access model
under an assumption the design rested on:

- **TCGPlayer closed its developer programme to new applicants** ([ADR 0002](adr/0002-tcgplayer-without-an-api.md)),
  which turned a continuous-sync connector into a file-based one.
- **Shopify retired legacy custom apps on 1 January 2026**, which replaced a pasted token
  with the OAuth client-credentials grant.

So the first question for every candidate is not "does it have an API" but **"is that API
open to a new applicant today, at my account tier, and what does approval take?"** A
documented API that requires a commercial agreement, a partner review, or a seller tier the
operator does not hold is, in practice, no API.

**A closed API is not a dead end.** `connector-tcgplayer` proves a `manual` channel —
CSV export/import through `listing.export`, `orders.import` and `inventory.import` — is a
real, working integration. If a marketplace offers seller CSV exports, that is a viable
connector, and the SDK and channel UI already support it with no core changes.

## What to answer for each candidate

Before writing code, a candidate should have all of these settled:

1. **Access** — open registration, or application/partner review? Any seller-tier gate?
2. **Auth** — OAuth 2.0, OAuth 1.0a, static key, or something bespoke? Token lifetime?
3. **Quantity** — can it _set_ an absolute quantity, or only apply a delta? (TCGPlayer's
   delta-only CSV is exactly why quantity sync does not exist there — a delta is not safe
   to re-upload.)
4. **Orders** — webhooks, a polling endpoint, or a file? Is there a stable per-line-item id
   for idempotency?
5. **Live state** — can it report current quantity per listing, for reconciliation?
6. **Identity** — is there a SKU-level id (condition/printing/language), or only a
   product-level one? Our `Sku` is `condition` + `printing` + `language`; a platform that
   models edition or finish separately needs the composite-token treatment TCGPlayer got.
7. **Rate limits** — calls/second and any daily quota, so `MinIntervalLimiter` can be set.
8. **Sandbox** — is there a test environment, or does verification mean touching a live
   storefront?

---

## Candidates

### eBay — _highest expected value; access model researched_

**Confidence: high that a suitable API exists, and high that it is open to us.**

- Sell APIs cover the shape we need: an Inventory API for offers and quantities, a
  Fulfillment API for orders, and an Account API. OAuth 2.0.
- Believed to support **bulk price and quantity update**, which maps directly onto our push
  model, and an event/notification mechanism for order events — so a continuous-sync
  connector with real webhooks looks plausible.
- **Note the ownership:** eBay acquired TCGplayer in 2022, so the two are the same corporate
  parent. Worth knowing when reasoning about why TCGplayer's programme closed, and whether
  eBay's own access is likely to follow.
- **Modelling risk:** eBay listings are listing-centric with variations, which may not map
  cleanly onto our SKU-per-condition model. Settle question 6 above early — this is the part
  most likely to be awkward.

#### The access gate, researched 2026-07-29 — _not_ what this document assumed

This section previously said to expect "a production keyset that needs an application review"
and called that review "the gate to confirm first". From eBay's published documentation, that
is **the wrong gate**, and it is pointing at the wrong API family.

**The approval machinery applies to the Buy APIs, not the Sell APIs.** The alarming language —
eBay Partner Network membership, "no guarantee that your application for production use will
be approved", a mandatory Application Growth Check before production — is written about the
**Buy** APIs, which are for partners building shopping experiences. This connector needs
**Sell**: Inventory, Fulfillment, Account. Those are documented as a self-serve production
keyset. So on present evidence eBay is **nothing like ADR 0002** — the door is open, and the
reason to be careful is different.

**The actual gate is the Marketplace Account Deletion/Closure notification**, and it is a
configuration step rather than a review. Every third-party developer must either subscribe to
it or formally opt out **before their first production API call**; the keyset stays inactive
until one of the two is done. Subscribing means standing up an endpoint that:

- is reachable over **public HTTPS** — the documentation explicitly forbids `localhost` and
  internal IP addresses;
- answers a `GET ?challenge_code=…` with a hash of the challenge code, a verification token
  and the endpoint URL, before eBay will accept it.

**That is a genuine problem for self-hosted software, and it is the thing to settle.** It is
the Shopify webhook shape again, but worse: there, a tunnel was a convenience for testing an
optional feature, and here a publicly routable HTTPS endpoint is a precondition for the
credential working at all. Requiring every operator to expose one before they can sync a
single listing is a serious onboarding cost for a product whose whole premise is that you run
it yourself.

**The opt-out is the escape hatch, and we have an unusually good claim to it.** eBay grants an
exemption to developers who do not persist eBay user data — the portal has a "Not persisting
eBay data" toggle and an exemption reason. This hub already refuses to ingest customer
identity on principle: ADR 0002's TCGPlayer work bans `ShippingExport` and `PackingSlips`
outright because they carry names and postal addresses. An eBay connector built to the same
rule would take an order id, its line items and their quantities — everything allocation
needs — and no buyer PII, because **the hub does not fulfil orders, it only decrements
stock.**

So the question to settle before writing code is a design decision, not a research task:
**can the connector be specified to persist no eBay user data at all, and is that enough for
eBay to grant the exemption?** If yes, the public-endpoint requirement disappears and eBay
becomes the easiest connector yet. If no, the connector needs a story for exposing an endpoint
that most self-hosters will not have, and that story should exist before any code does.

Two caveats on the above, stated plainly because they are not verified:

- **Exemption eligibility is eBay's call, not ours.** Community threads show developers being
  asked to justify it and not always succeeding. The argument above is a good one; it is not a
  guarantee, and nobody has filed it.
- **Nothing here has been tested against a real account.** This is documentation research
  only. The first real step is a developer account and a **Sandbox** keyset, which needs none
  of the above — build and prove the whole connector in Sandbox, then deal with the
  notification question at the point of going live. That ordering also matches eBay's own
  expectation that a selling application demonstrate its end-to-end flow in Sandbox.

**One capacity note for later:** the default keyset is documented around **5,000 calls/day**,
with more available only after the Application Growth Check. For a continuous-sync product
that is a real ceiling worth sizing against expected listing counts, and it is the one place
the Growth Check does become our problem.

### Cardmarket (MKM) — _biggest European reach; access researched 2026-07-30_

**Two of this section's original assumptions were wrong.** It previously said access was
believed tiered, "the same shape as the TCGPlayer problem", and that this was the thing to
confirm first. Confirmed, and it is not:

- **No commercial or professional account is required for API access.** Any seller account
  can create an app from its profile page. Tier affects _volume_, not admission: standard
  users get 600 requests/minute and 50,000/day; professionals get 100,000/day with 30,000
  of that capped for marketplace requests.
- **OAuth 1.0a with HMAC-SHA1 signatures is confirmed**, not merely believed — the
  `Authorization` header carries `oauth_consumer_key`, `oauth_token`, `oauth_nonce`,
  `oauth_timestamp`, `oauth_signature_method`, `oauth_version` and `oauth_signature`.
  Budget real time for the signing implementation; nothing else here needs it.
- **The API host has moved.** `api.cardmarket.com` now answers **410 Gone** — it migrated
  to `apiv2.cardmarket.com` (documented deadline 1 May 2026, already past). Anything found
  in an older tutorial points at a dead host.
- **A sandbox exists** at `sandbox.cardmarket.com`, but the documentation itself noted it
  had not been updated for over two years. Treat it as better than nothing, not as a
  faithful mirror.

**The real problem is quantity, and it is the TCGPlayer problem again** (question 3). There
is **no absolute set**. Stock quantity changes only through `PUT /stock/increase` and
`PUT /stock/decrease`, and the ordinary article `PUT` explicitly "can't be used to increase
or decrease the stock's quantity". Up to 100 articles per batch.

**But it is not fatal here, and the difference from TCGPlayer matters.** TCGPlayer's delta
is unusable because the file is prepared offline and must stay safe to re-upload, with no
read at push time. Cardmarket exposes current stock, so a connector can **read the article's
count and compute the delta at push time** — precisely the compare-and-swap
`connector-shopify`'s `setQuantity` already does for `inventorySetQuantities`. That pattern
exists and is proven; this would be its second user.

Two smaller findings: articles model `idLanguage`, `condition`, `isFoil`, `isSigned` and
`isAltered` as **separate fields**, which is a better fit for our `Sku` than TCGPlayer's
four-in-one string and needs no composite-token treatment. And increasing stock can fail
outright because of per-seller-type limits on how many copies of one article may be held —
a failure mode with no analogue in any connector so far.

### CardTrader — _researched 2026-07-30; strongest non-eBay candidate_

**Confidence: high, and it has moved to the front of the queue.**

On documentation alone this is the **best-shaped API of every candidate here**, eBay
included:

- **Self-serve bearer token**, taken from the profile settings page. The documentation
  states no approval step, no tier requirement and no eligibility criteria — though see the
  caveat below.
- **Absolute quantity is supported.** `PUT /products/:id` takes a `quantity` parameter
  directly, with `POST /products/:id/increment` offered separately for relative
  `delta_quantity` changes. That makes it the only candidate researched so far that maps
  onto `listing.quantity` with no delta gymnastics at all.
- **Order webhooks with cryptographic signatures** — "will notify your endpoint whenever an
  Order is created, modified or deleted", configured via profile settings or the `/app`
  endpoint. That is `orders.webhook` plus `verifyWebhook` almost exactly as the SDK already
  shapes them.
- Bulk endpoints (`/products/bulk_create`, `/bulk_update`, `/bulk_destroy`), a CSV path
  (`/product_imports`), and `/products/export` for enumeration — which would satisfy
  `listing.enumerate` and `reconcile` without inventing anything.
- Order management covers ship, tracking code and cancellation, though **§6 says we never
  cancel or modify an order**, so only the read side is in scope.

**The caveat, and it is the one this project keeps learning:** third-party sources describe
API access as available "to active sellers on appropriate plans", which is exactly the kind
of tier gate the documentation does not mention and ADR 0002 exists to remember. **Confirm
against the operator's own account before building.** A token visible in profile settings
would settle it in a minute.

#### Settled and detailed, 2026-08-03

**The tier gate is not a gate here.** The operator has a working production token — the
Postman collections they exported carry a bearer JWT issued by `cardtrader-production` for
their own app. That is the confirmation the section above asked for, and it was obtained
without an application. **No live call has been made yet**, so what follows is still
documentation plus a credential, not a probe: the ADR 0002 standard of evidence is a request
that returned data, and this is not that.

The collections are in `private/cardtrader/` and **must stay there** — they embed that token
in an `Authorization: Bearer` header, and its `exp` is in 2126, so it is effectively
permanent. Treat it as a live credential, not a sample.

The reference fills in what mattered and could not be guessed:

- **`user_data_field` on a product is the SKU-code home.** `POST /products` and
  `PUT /products/:id` both take it, described as free-form seller metadata. That is
  CardTrader's analogue of the Shopify seller-SKU field, so `listing.sku` and the `hub-sku`
  `certain` path transfer directly — and unlike Shopify's, it is a field whose _purpose_ is
  seller bookkeeping, so writing to it overwrites nothing the platform relies on.
- **Products carry a `blueprint_id`**, and `GET /blueprints/export?expansion_id=` enumerates
  them. So CardTrader has its own catalogue identity that must be mapped, exactly as
  tcgcsv's `productId` is — a `CatalogExternalRef` source, not something derivable.
- **Webhook signing is the same shape as Shopify's**: a `Signature` header carrying a
  base64 HMAC-SHA256 of the raw body, keyed on the app's `shared_secret`. `verifyWebhook`
  needs no new concepts, and the raw-body plumbing already exists.
- **`PATCH /app` sets `webhook_url`**, so a subscription can be registered from the
  connector rather than by hand in a settings page.
- **Webhooks carry `mode: test|live`.** A test mode is worth knowing about before building
  — nothing else researched here offers one.
- **Rate limits are published**: 200 requests / 10s in general, 10/s on
  `marketplace/products`, and **1/s on job status**. The last one shapes the bulk path, which
  is asynchronous: `bulk_create`/`bulk_update`/`bulk_destroy` return a job, polled at
  `GET /jobs/:uuid`.
- **Pagination** is `page` + `limit`, limit capped at 100.

**The one genuinely subtle thing, and it belongs in the inbound worker.** A webhook is not
automatically a sale. CardTrader's own guidance is to decrement stock only when
`via_cardtrader_zero: true` **and** `state: "hub_pending"`, or `via_cardtrader_zero: false`
**and** `state: "paid"` — every other combination is an update to an order already seen.
Getting that wrong double-decrements, which is the failure this hub exists to prevent. It is
also a second sale-detection rule beside Shopify's, so it belongs in the connector's
`parseWebhook`, not in the core.

**Out of scope: buying.** `/cart/add`, `/cart/purchase` and the CardTrader Zero
`ct0_box_items` endpoints are a purchasing flow. This hub sells; nothing in the model has a
buyer side, and §6's "we never cancel or modify an order" already draws the same line on the
order endpoints (`ship` and `tracking_code` are writes we would not make either).

#### The first live calls, 2026-08-03 — and the catalogue question is settled

**The API answers.** Read-only `GET`s with the operator's own token: `/info`, `/games`,
`/expansions` and `/blueprints/export`. This is the ADR 0002 standard of evidence — requests
that returned data — which everything above this heading lacked.

- **14 games**, and the breadth is the point: Magic, Pokémon, Yu-Gi-Oh!, Flesh and Blood,
  Digimon, Dragon Ball Super, Vanguard, One Piece, Lorcana, Star Wars Unlimited, Union
  Arena, Riftbound, Gundam, Sorcery. **3,792 expansions**, 849 of them Pokémon and 787
  Magic. `/expansions` also returns `game_id`s absent from `/games` (2, 3, 7, 11, 12, 14,
  17, 19) — retired lines, so a consumer must not assume the two agree.
- **A blueprint publishes its own cross-references**, which is the thing that could not be
  guessed and the reason this is worth building as a `CatalogSource` first:

  | Field             | Bloomburrow | Phantasmal Flames | Romance Dawn | BLB Art Series |
  | ----------------- | ----------- | ----------------- | ------------ | -------------- |
  | `tcg_player_id`   | 95%         | 92%               | 97%          | 100%           |
  | `card_market_ids` | 96%         | 98%               | 100%         | 100%           |
  | `scryfall_id`     | 77%         | 0% (Magic only)   | 0%           | 39%            |

  **`tcg_player_id` is the convergence key**, at 92–100% across every game measured — not
  Magic-only the way Scryfall's is. Verified against the ledger: CardTrader blueprint
  `353122` "Mega Charizard X ex" carries `tcg_player_id: 662182`, which is exactly the id
  the hub already holds for that card from tcgcsv. So an ingest converges on existing
  `CatalogItem`s through `CatalogExternalRef` **by design**, where today it happens by luck
  — tcgcsv and Scryfall both emitting `tcgplayer` was never a guarantee.

- **`fixed_properties` carries `collector_number`** (`"013"`) and a per-game rarity. That is
  the field the "collector numbers in a title" work was deferred for — a second source
  supplies it natively, which changes that calculation.
- **`editable_properties` declares the condition vocabulary** — Mint, Near Mint, Slightly
  Played, Moderately Played, Played, Poor — plus `signed`, `altered` and a per-game
  language list. Six conditions, not TCGPlayer's seven; a mapping is needed and must not
  guess.
- **`/blueprints/export?expansion_id=` returns a whole expansion in one response**, no
  pagination. 433 for Bloomburrow, 156 for Phantasmal Flames. That is `fetchSet` exactly,
  and `/expansions` is `listSets` — so CardTrader is ingestible, unlike Scryfall.
- **There is no blueprint search endpoint and no `GET /blueprints/:id`.** So the source is
  the same shape as tcgcsv — an importer wearing a search interface — and `fetchById` can
  only resolve products from expansions already read. Ingest-first is the honest design.
- **`/info` returns the app's `shared_secret`**, the webhook signing key. Treat that
  response as a credential; it must never reach a tracked file or a log.

**The one thing that must be built before any of it: catalog sources have no credentials.**
`CatalogService.makeCtx` hardcodes `secrets: {}`, so CardTrader is the first source needing
authentication. No migration is required — `Credential.ref` is a free unique string, so
`catalog:<sourceKey>` works with the existing AES-GCM store and its ref-bound AAD.

**Still open before building the _connector_:** whether `products/export` returns enough to satisfy
`listing.enumerate` on its own, what a real order webhook body looks like, and whether the
blueprint catalogue can be matched to `CatalogItem` well enough to avoid hand-mapping every
card. All three are one authenticated call away, using the token already in `private/`.

### Mana Pool — _researched 2026-07-30; a public API does exist_

**The previous "genuinely unknown to me" is resolved: there is a public API**, documented at
`manapool.com/api/docs/v1`, and Mana Pool advertises it to sellers directly — "Large stores
with custom backends can also use the Mana Pool API to connect."

- Positioned as an **open** API for developers "whether building tools for your own use or
  creating solutions for other sellers", which is the opposite posture to TCGPlayer's closed
  programme.
- They already integrate Crystal Commerce, CCGSeller and Shopify/BinderPOS, and state
  explicitly that cross-posting to other markets is allowed with **no lock-in** — worth
  noting, because a marketplace that forbids cross-listing would be incompatible with a
  pooled allocation model.
- Magic only, which caps the value for a store whose inventory spans 21 product lines.

**Not yet established:** the authentication method, whether quantity can be set absolutely,
order delivery, and rate limits. The documentation page did not render usefully to an
unauthenticated fetch; read it in a browser, or create a seller account and mint a key.

### CardNexus — _researched 2026-07-30; it is a marketplace, and more_

**The entity question is settled.** CardNexus is a genuine multi-game peer-to-peer
**marketplace** where a seller holds and lists inventory — so it is a connector candidate,
not merely a price index. It is also a collection tracker and a price aggregator drawing on
other marketplaces, spanning 29 countries and 9 currencies.

- **Public API with a single bearer token (an API key)** in the `Authorization` header,
  minted from the account's own API keys section — self-serve on the evidence available.
- Exposes **accounts, inventory, listings, orders, payouts and the catalogue** across Magic,
  Pokémon, One Piece and others, and the documentation has dedicated guides for **webhooks**
  and **rate limits**.
- **It is plausibly both interfaces at once.** The catalogue and aggregated pricing could
  make it a `CatalogSource`, while inventory/listings/orders make it a `Connector`. The SDK
  already contemplates exactly this — a package may export both — so that is a supported
  shape rather than an awkward one. It would also be the first non-TCGPlayer-derived
  catalogue covering more than Magic, which is the gap `catalog-tcgcsv` currently fills
  alone.
- **Unestablished:** absolute vs delta quantity, condition/finish/language modelling, and
  how much seller liquidity actually exists. The last one decides whether any of it is worth
  building.

### Others — _researched 2026-07-30_

This table was previously guesswork. It has been checked, and the guesses were mostly right
about shape and wrong about which ones are reachable.

| Candidate            | Access model, verified                                        | Verdict                                   |
| -------------------- | ------------------------------------------------------------- | ----------------------------------------- |
| **Whatnot**          | Real GraphQL Seller API — **closed to new applicants**        | Blocked. Watch for it reopening.          |
| **TikTok Shop**      | Open Platform REST API; Custom App + ~2–3 day scope review    | Viable; gates are seller-side. See below. |
| **Amazon (SP-API)**  | Open, but Professional account + developer-profile review     | Viable; heaviest onboarding here.         |
| **Crystal Commerce** | Has a JSON API and a partner programme                        | **A competing hub, not a channel.**       |
| **BinderPOS**        | No public API; integrates via its own Shopify app             | **Would collide with us in Shopify.**     |
| **Card Kingdom**     | No seller API. Third-party scrapers expose its _prices_ only. | Price data at best, not a channel.        |
| **Cardsphere**       | No public seller API found                                    | Not pursuable.                            |
| **COMC**             | No public seller API found                                    | Not pursuable.                            |

#### Whatnot — the exact ADR 0002 shape, again

The guess was "likely partner-only access, if any". Confirmed, and precisely: the API is
real, GraphQL, with staging (`api.stage.whatnot.com/seller-api/graphql`) and production
endpoints, covering product management and **notifications when products sell** — the two
things a connector needs. Its own documentation then says it is in Developer Preview and
**"not accepting new applicants for access at this time"**, available only to "select beta
partners".

So it is a fully documented, well-shaped, completely unobtainable API. That is TCGPlayer
verbatim. **Do not plan around it**, and do not treat the quality of the documentation as
evidence of availability — that inference is the one this project has now been burned by
twice.

_Re-checked 2026-08-12: still "not accepting new applicants". Unchanged._

#### TikTok Shop — _researched 2026-08-12_, and it sorts differently from Whatnot

The obvious comparison is Whatnot — live/video commerce, collectibles audience — but the
access model is the opposite bucket:

- **Trading cards are a permitted category.** Sealed and live-opened cards are allowed
  outright; **pre-owned cards — i.e. singles — are invite-only.** Collectibles sellers need
  a Shop Performance Score ≥ 2.5 and may need authenticity/condition documentation.
- **The API is real and reachable**: TikTok Shop Open Platform, REST with OAuth, product /
  inventory / order endpoints and order webhooks — the right shape for a `Connector`.
  Access is self-registration in the Partner Center, then a **Custom App** (their term for
  an app distributed to individual sellers rather than published — exactly this hub's
  shape), then per-scope permission applications that TikTok reviews in **~2–3 business
  days**. Bucket 2 (application), but far lighter than Amazon SP-API.
- **The real gates are seller-side, not API-side.** A US seller account with business
  verification, the collectibles category requirements, and — for singles — the pre-owned
  invite. Establish those before any connector work: the account is the hard part, not the
  code.

Sources: seller-uk essay 3291731840829206 (trading cards policy), seller-us essay
2274231656367918 (collectibles requirements), partner.tiktokshop.com authorization
overview (202407).

#### Amazon SP-API — open, but the gate is a tier and a review

Reachable, and more so than "heavy onboarding" suggested, because a **private seller
application** for a store you own is _self-authorized_ — no Appstore listing, no public
OAuth flow, no solution-provider agreement. That removes most of the feared weight.

What remains is real: a **Professional selling account** (Individual accounts are not
eligible), being the primary account user, identity verification, and a developer profile
describing the data required and its security handling. It is an application that can be
refused, so it belongs in the "establish access first" bucket rather than the self-serve
one.

#### Crystal Commerce and BinderPOS are not channels — they are us

The most useful correction in this section. Both were listed as integration candidates; both
are **inventory hubs in their own right**, and that changes the question from "can we
connect" to "should we".

- **Crystal Commerce** syncs one inventory across Amazon, eBay and TCGplayer — the same job
  this project does. It has a JSON API and a technology-partner programme, so connecting is
  possible, but it would mean treating Crystal Commerce as the system of record and this hub
  as a client of it. That is a different product.
- **BinderPOS** is a TCG point-of-sale that pushes catalogue and pricing **into Shopify**,
  twice daily, and pulls marketplace orders back. An operator running both it and this hub
  would have **two systems writing the same Shopify inventory**, which is not an integration
  but a race — and precisely the drift reconciliation exists to detect, arriving nightly
  and forever. If the operator uses BinderPOS, that is a fact to establish before pointing
  this hub at the same store, not a connector to build.

#### The rest are not storefronts

Unchanged and still the point: **buylist, consignment and trade platforms are not
storefronts.** Our allocation model assumes we hold stock and list it. Card Kingdom quotes
buylist prices rather than accepting listings, COMC takes physical possession, and
Cardsphere trades on credit. None fits `fixed`/`pooled` allocation, and none of the three
exposes a seller API anyway. Card Kingdom's data is reachable only through third-party
scraping services, which is a licensing question before it is a technical one.

#### One aggregator worth knowing about

**TCGAPIs** is a commercial third-party API unifying catalogue, SKU pricing and listings
across Cardmarket, CardTrader, Mana Pool, Card Kingdom and Cardsphere. That is a
`CatalogSource` shape, not a connector — a possible alternative or complement to
`catalog-tcgcsv`, and the only route found to Cardsphere and Card Kingdom data. It is paid
and third-party, so it trades the tcgcsv problem (a community CDN with no SLA) for a vendor
dependency. Noted, not recommended.

### What the access models actually look like, across everything researched

The single most useful output of this research is that the candidates sort into four
buckets, and the bucket predicts the work far better than the feature list does:

1. **Self-serve today** — CardTrader, Cardmarket, CardNexus, eBay (Sell), and probably Mana
   Pool. A token or key from an account page. Build against these first.
2. **Application with a real chance of refusal** — Amazon SP-API (Professional tier plus a
   reviewed developer profile), and TikTok Shop (lighter: Custom App plus a ~2–3 day scope
   review, but singles need the pre-owned invite on the seller account).
3. **Closed to new applicants** — TCGPlayer and Whatnot. Both fully documented. Both
   unobtainable. File-based connectors or nothing.
4. **Not a channel at all** — Crystal Commerce and BinderPOS (competing hubs), Card Kingdom,
   COMC and Cardsphere (not storefronts), TCGAPIs (a catalogue).

Two of the seven "others" turned out to be category errors rather than access problems,
which is worth remembering when the next name is added to this list: **ask what it is before
asking whether it has an API.**

## Catalogue gaps to re-check — _not_ candidates

A game the operator stocks that no registered `CatalogSource` carries. Deliberately not
under Candidates: these are not channels, and the doc's own closing lesson is to ask what a
thing is first. The remedy is usually **waiting**, not building — `catalog-tcgcsv` mirrors
TCGPlayer's catalogue, so anything TCGPlayer adds arrives here for free.

Nothing is blocked while a gap is open. The ledger holds a game no catalogue knows:
`POST /inventory` creates an item from a name alone, `CatalogItem.game` is nullable, and a
SKU with no `CatalogExternalRef` still gets a valid `hub:<skuId>:…` code, so it can be
listed on Shopify and tagged by the normal rules. What is missing until a source appears is
search-by-name at intake, images, and **market prices** — so no repricing for its singles.

### Palworld TCG — _re-checked 2026-12-16: tcgcsv is now populated and ingestable_

**Update 2026-12-16 — the skeleton below has filled in.** Category 91 now has **10 groups**
(BP01 Dawn of Palpagos, BP02 Legends Awaken, BP03 Eternal Ascent publishing 2027-01-29,
three trial decks, a sleeve-and-card set, promo and prototype cards), and they hold real
products **and prices** — measured: BP01 **330 products / 238 price rows**, BP02 **168 / 168**,
promos 60 / 56, 51 in each Eternal Ascent trial deck. So the zero-code ingest
described next is available now, and it is the thing the "Palworld game merge" was benched
waiting for. The non-convergence note below applies the moment it runs.

_The original 2026-08-31 entry, kept for what it explains:_

**The wait is ending as predicted.** tcgcsv now carries **category 91, "Palworld OFFICIAL
CARD GAME"**, with 3 groups matching Bushiroad's launch lineup exactly (BP01 Dawn of
Palpagos and both trial decks) — but every group holds **0 products and 0 prices** so far:
a skeleton, not yet ingestable. Re-check the group product files in a week or two; the day
they populate, ingest from `/catalog` with zero code and repricing gains Palworld.

**When that ingest runs, remember the non-convergence note below**: cards taken in through
the Bushiroad `palworld` source carry no TCGPlayer id, so tcgcsv's rows will arrive as
_separate_ items — the duplicates screen migrates them, and matching collector numbers
(stored verbatim by both sources) are its strongest evidence tier.

Also new in the same check: **category 92, "Cyberpunk TCG"** — the Cyberpunk 2077 game
(_Welcome to Night City_ Beta, publishing 2026-09-10), **not** Neuroscape, and also still
empty of products. If the store will stock it, tcgcsv covers it from day one. CardTrader
was unchanged at 14 games (no Palworld, no Neuroscape), and Bushiroad's own database still
lists the same 4 sets.

The original entry, kept for the reasoning:

#### As of 2026-08-17 — too new, re-check tcgcsv

Bushiroad's Palworld OFFICIAL CARD GAME launched **2026-07-30** (first set _Dawn of
Palpagos_; English, Japanese and Simplified Chinese). Checked live against both ingesting
sources on 2026-08-17:

| Source     | Result                                                               |
| ---------- | -------------------------------------------------------------------- |
| tcgcsv     | 90 categories, none Palworld. Newest is `90 CookieRun: Braverse TCG` |
| CardTrader | 14 games, none Palworld. Newest are Riftbound, Gundam, Sorcery       |
| scryfall   | Magic only — not applicable                                          |

**The blocker is that TCGPlayer has no Palworld category yet**, so tcgcsv has nothing to
republish. That is a timing problem, not an access one, and it resolves itself: the day
TCGPlayer opens the category, tcgcsv carries it and the operator ingests it with **zero
code** — exactly how Pokémon Japan (category 85) removed the case for building TCGdex.

**So: re-check `GET https://tcgcsv.com/tcgplayer/categories` every few weeks** rather than
building anything. A bespoke source against a fan site or a JP retailer would be real work
that tcgcsv makes redundant on arrival, and it would be the third source in an id space
none of the others share. Remember the User-Agent — that CDN answers 401 to a blank one.

### Neuroscape TCG — _re-checked 2026-08-31: still no category; the import remains the path_

Neither of the two categories TCGPlayer has added since (91 Palworld, 92 Cyberpunk TCG —
the Cyberpunk 2077 game, despite Neuroscape also being a cyberpunk TCG) is Neuroscape, and
CardTrader's games are unchanged. Wide retail was 2026-08-28; keep re-checking a few weeks
out. The original entry:

#### As of 2026-08-22 — no viable source — covered by the catalog import instead

An indie cyberpunk TCG (Kickstarter-funded, ~$570k, printed by WJPC, distributed by PHD),
launch set _Genesis_ (256 cards, `GEN-N` collector numbers), wide retail release
2026-08-28. Checked live: **not in tcgcsv's 90 categories and not among CardTrader's 14
games.**

The publisher has a card database — `playneuroscape.com/cards` — but it is a **Carde.io
"Play Network" white-label**, and unlike Bushiroad's Palworld site there is no
unauthenticated JSON behind it:

- The data endpoint that exists (`api.admin.carde.io/api/v2/games/134/cards/`) answers
  **401**; the public gallery gets its data server-side through Next.js RSC, so nothing
  machine-readable is exposed. No sitemap, no robots, no public Carde.io developer API
  (searched; only a support knowledge base).
- **The card images are 24-hour signed GCS URLs** (`spicerack_media/cards/neuroscape/
GEN-N.webp?X-Goog-Signature=…`). That is the decisive obstacle even if the data were
  reachable: a stored `imageUrl` would 403 within a day, breaking listing images and the
  browser — and fixing that means re-hosting media, a pipeline the hub deliberately does
  not have.

So a live `CatalogSource` here would mean scraping a hydrated SPA, reverse-engineering
guest auth, and solving image expiry — high effort, fragile, unofficial. **Do not build
one.**

**What was built instead is the generic catalog import** (`POST /catalog/import` and the
`/catalog` screen's Import panel), which sidesteps every obstacle above: a one-shot
browser scrape (`private/dev/scrape-neuroscape.mjs`, playwright-core driving installed
Chrome — all 256 Genesis cards with names, numbers and image URLs) loads the set into the
local catalog under the `imported` source, so the cards are searchable at intake and
listable on Shopify like anything else. **The 24-hour image expiry stops mattering at the
Shopify boundary**: `productCreate` ingests the image and re-hosts it on Shopify's own
CDN permanently (proven back in the Black Lotus creation), so the signed URL only has to
be alive on the day a product is created — and re-running the scrape plus a re-import
refreshes expired URLs for whatever is created later, without renaming anything.

**The reason for hope is Elestrals**: also a Carde.io game, also PHD-distributed, and it
_is_ a TCGPlayer category (83, in tcgcsv). So "TCGPlayer may not add it" is not a foregone
conclusion for this exact shape of game — categories tend to follow wide retail, which is
2026-08-28. Re-check the categories endpoint a few weeks after that. The day a real source
appears its ingest will **not** converge on the imported rows (no shared id namespace, by
construction), so the migration is a session on the duplicates screen — collector numbers
match, which is the screen's strongest evidence tier.

#### The gallery went empty, 2026-12-16 — the scrape cannot refresh images right now

Re-running `scrape-neuroscape.mjs` to refresh the expired image links failed with "No cards
found". **Not a script bug and not blocking:** the public gallery returns no cards at all.
Driving the real page in headless Chrome, and confirmed by the operator in an ordinary
browser, a search for a card known to exist ("Hex") returns nothing. The page's own request
— `POST api.admin.carde.io/api/v2/deckbuilder/cards/search-with-filters/` with
`{"game_id":134,"query":…,"limit":50,"offset":0}` — answers 200 with
`{"cards":[],"total":0}`, and so does the same call with no query. The filter menus still
render, so the page works; the card index behind it is empty (an outage, a data migration, or
the gallery deliberately withdrawn — unknown).

**Two things have changed since August, so expect the script to need rework when cards
return:** the gallery no longer lists everything on load (it shows "No cards found. Search for
a card or use the filters" until a query is made), and the card data is fetched client-side
in pages of 50 rather than server-rendered, so the script's `img[src*="/_next/image"]`
selector may no longer match. The sturdier approach then is to drive the page's own search
and read the page's own responses — **not** to call the Carde.io API directly, which was
deliberately ruled out above. Do not build that blind: there is nothing to test it against.

**What this costs:** only image refreshes. The imported rows keep their names and numbers; the
stored August image links have expired, which matters only on the day a Shopify listing is
created (Shopify copies the image at creation). Until the gallery returns, add the photo by
hand on the product. **Sealed product is unaffected** — it was never scraped and carries no
images.

Unofficial fallbacks if it ever becomes urgent: `mainframemeta.com` (fan deck builder
claiming all Genesis cards) and the Fandom wiki — both scrape targets with no stability
promise, both worse than waiting.

#### Sealed product, 2026-12-16 — built from the distributor's own list

The scrape covers cards only; the card gallery lists no boxes. Sealed product comes from
**PHD Games**, the distributor, whose three Neuroscape announcements (Kickstarter,
Unlimited, Unlimited Reprint) carry **item codes, MSRPs and release dates**, cross-checked
against Asmodee USA (`NSGENUN…` codes) and Zulu's Games (UPCs). The codes are the ids; a
name is permanent once imported, so the table is a static, annotated script
(`private/dev/build-sealed.mjs` → `private/neuroscape-sealed.json`) rather than a scraper
of three retailers' HTML.

Emitted (9, all under set `Genesis`, namespace `neuroscape`): the Kickstarter Edition
booster display and its three 2-player kits (Hacker/Cybernetic, Corpo/Dustrunner,
Thrasher/Mystic), and the Unlimited Edition booster display, retail booster pack, 2-player
kit, Master Diver Kit and RAM Station. The edition is in the **name**, not a second set —
cards and boxes then share one `Genesis` row on the catalog screen.

**Deliberately not emitted**, with codes kept in the script so nobody re-derives them:
the **Unlimited Reprint** line (`…RP`; releases January 2027, so names and contents may
still move) — add it when it ships; and `NSCGENUNWC01` **Welcome Kits (Limit 6)**, a free
store demo give-away rather than stock.

### Jurassic Park TCG — _built 2026-12-16; no marketplace carries it, so the publisher's own data is the source_

CardMonster Inc.'s game, first sets released 2026-11-20: starter decks ST01 _When
Dinosaurs Ruled the Earth_ and ST02 _The Gate Is Open_, booster BS01 _Outland Predator_,
and the expansion EX01 _Raptor Strike_. **Not in tcgcsv** (newest category 95, checked
2026-12-16) and, per the check recorded in the fetch script on 2026-12-15, not on
CardTrader. The same shape as Neuroscape and Palworld: ingest-by-import until a catalogue
appears.

**Cards — 286, from the publisher's own static file.** `jurassicparktcg.com/data/cards.json`
is the file the site's own card browser loads; the set names are in its JavaScript bundle.
Two requests, no browser, no authentication (`private/dev/fetch-jurassic-park.mjs` →
`private/jurassic-park-cards.json`, namespace `jurassic-park`). Verified identical to the
live file on 2026-12-16: BS01 **119** (96 base + 23 parallel), EX01 **63** (52 + 11), ST01
22, ST02 22, five `ARX*` area-card sets (16) and five promo sets (44). Names embed the card
number so the storefront search finds it (`Spinosaurus [Flame] - BS01-001`,
`… (Parallel) - BS01-001`); the card's id is the publisher's own.

**The Terms cover data, not just images — read before enabling images.** §07(a) forbids
copying or commercially exploiting "Site content, including card images **and card data**,
without authorization"; §07(d) forbids bots that impose "unreasonable burden". `robots.txt`
allows generic agents and reserves AI _training_ (`ai-train=no`), which an inventory import
is not, and this is two requests. But the operator is a commercial seller, so the sensible
reading is that the **permission being asked of the publisher should cover the data too**.
Images are therefore **off** (`--images` adds `cdn.jurassicparktcg.com/cards/full/<id>.png`,
and a re-import fills them in without renaming anything).

**A count discrepancy that turned out not to be a gap.** Retailers describe BS-01 as
"101 types + 24 Parallel" and EX-01 as "57 types + 11 Parallel"; the publisher lists 96 + 23
and 52 + 11 — five base cards short in each set, which reads as unpublished chase cards.
It is probably not. Compared rarity by rarity, **everything above common matches exactly**
(BS-01: SSR 2, SR 8, R 20, UC 28; EX-01: SSR 2, SR 6, R 10, UC 15), and the whole gap is
**5 commons per set** — the number of area-card colour groups, all of which the publisher
files separately under `ARXB/G/M/P/R` (all common). BS-01's one extra parallel is
`ARXM-002_p1`, which exists. So the retailers appear to count the area types inside each
set while the publisher lists them under shared codes. **Probable, not proven** — the
per-set area allocation cannot be confirmed from outside. Do not probe the image CDN for
numbers past the published range: that is spoiler-hunting under the same Terms.

**Sealed — 6 products** (`private/dev/build-sealed.mjs` → `private/jurassic-park-sealed.json`),
ids are the **manufacturer item codes**, because three retailers disagree on titles but
share the code — one calls BS-01 "Silent Giant", another "Outland Pedator", for the same
`JPCBS00101R`. A `-BOX`/`-PACK` suffix separates two products that share a code.

| Id                 | Product                                        | Seen at                        |
| ------------------ | ---------------------------------------------- | ------------------------------ |
| `JPCBS00101R-BOX`  | Outland Predator (BS-01) Booster Box           | Flipside, Stomping Grounds, MM |
| `JPCBS00101R-PACK` | Outland Predator (BS-01) Booster Pack          | Miniature Market only          |
| `JPCEX00101R-BOX`  | Raptor Strike (EX-01) Extra Booster Box        | Flipside, Stomping Grounds, MM |
| `JPCEX00101R-PACK` | Raptor Strike (EX-01) Extra Booster Pack       | Miniature Market only          |
| `JPCST00101F`      | When Dinosaurs Ruled the Earth (ST-01) Starter | Flipside, Stomping Grounds, MM |
| `JPCST00102F`      | The Gate Is Open (ST-02) Starter Deck          | Flipside, Stomping Grounds, MM |

Box: 24 packs of 6 cards. Starter: 44 Dinosaur, 16 Event, 3 Character and 12 Area cards,
plus a playmat and rulebook. **Judgement calls, since names are permanent:** the publisher's
spelling wins over the retailers' typos ("Dinosaurus", "Rule", "Pedator"), and EX-01 is
"Extra Booster" (the distributor-feed wording) although the publisher's site says
"Expansion Pack". **The 24-box cases** (`JPCBScase00101R`, `JPCEXcase00101R`) are
deliberately **not** emitted: one retailer lists them under SKUs that look retailer-made,
and a name cannot be changed later. Add them when a second source carries them.

**When a real catalogue appears** its ingest will not converge on these rows (no shared id
namespace, by construction), so the move is a session on the duplicates screen — collector
numbers match, its strongest evidence tier. TCGPlayer categories follow wide retail, so
re-check `tcgcsv.com/tcgplayer/categories` a few weeks out.

**Proven through the real application, not just generated.** All four files (286 + 6 Jurassic
Park, 256 + 9 Neuroscape) were imported into a fresh database through the **published 0.16.2
image**: zero problems, a re-import creates nothing, sets group as expected (BS01 = 119 cards
\+ 2 sealed), intake search finds boxes and cards, and taking a sealed box and a card into the
ledger produced `SEALED/NORMAL/EN` and `NM/NORMAL/EN` SKUs.

## Suggested order

1. **eBay** — largest reach, most likely to have a genuinely usable API, and the strongest
   test of whether the connector SDK generalises past Shopify. Everything so far has been
   built against one continuous-sync platform, so the second one is where the seam either
   holds or does not. **The access research is done** (2026-07-29): the Sell APIs are
   self-serve, so the feared approval gate does not apply, and the real blocker is the account
   deletion notification's public-HTTPS endpoint — which the persistence exemption may remove
   entirely. Start in **Sandbox**, which needs none of it.
2. **CardTrader** — this was "Cardmarket or CardTrader, research both first". The research
   is done (2026-07-30) and it separates them clearly. CardTrader has a self-serve bearer
   token, **absolute quantity setting**, signed order webhooks, bulk endpoints and an export
   for enumeration — it maps onto the existing capability set with less adaptation than eBay
   does. **The tier question is settled** (2026-08-03): the operator already holds a working
   production token, so there is no gate. It has a `user_data_field` the SKU code fits, and
   webhook signing identical in shape to Shopify's. **This is the one to build next.**
3. **Cardmarket** — bigger European reach, but more work for it: OAuth 1.0a signing, and
   quantity only through increase/decrease, so a read-then-delta push like
   `connector-shopify`'s compare-and-swap. Admission is _not_ gated on seller tier, which was
   the feared blocker and is now ruled out.
4. **CardNexus** — no longer "establish what it is": it is a multi-game marketplace with a
   self-serve API key covering inventory, listings, orders, webhooks and a catalogue. The
   open question is now commercial, not technical — whether it has enough seller liquidity
   to be worth a connector. It is also the only candidate that could be a `CatalogSource`
   and a `Connector` in one package.
5. **Mana Pool** — a public API exists, so it is no longer a fast no. Magic-only, which caps
   its value against an inventory spanning 21 product lines. Cheap to settle: mint a key and
   read the docs.

**None of the above has been verified by obtaining a credential and making a call.** It is
documentation research, which is exactly the evidence that proved insufficient for
TCGPlayer — a documented API is not an obtainable one. Treat every "self-serve" here as a
claim to test on the operator's own account first, in one sitting, before any code.

A useful side effect of doing eBay second-after-Shopify: anything that has to change in
`packages/connector-sdk` to accommodate it is a genuine finding about the abstraction, and
much cheaper to learn now than after four connectors depend on it.
