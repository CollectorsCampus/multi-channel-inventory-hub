/**
 * The values that cross the connector boundary.
 *
 * Two rules shape everything here:
 *
 *  1. **Money is integer cents.** Never a float, never a formatted string. A
 *     rounding error in a price is a real financial defect.
 *  2. **Connectors never compute quantities.** Requests carry the quantity the
 *     core has already decided on. A connector that derives one has broken the
 *     abstraction the whole design rests on.
 */

/** Per-call context. Credentials live here and nowhere else. */
export interface Ctx {
  /** Which configured channel this call is for. */
  channelInstanceId: string;

  /** Parsed, non-secret connector config, shaped by the connector's configSchema. */
  config: Record<string, unknown>;

  /**
   * Decrypted secrets, supplied by the core's credential store at call time.
   *
   * Never persist these, never log them, and never write them back into
   * `config` — the core encrypts them at rest precisely so they exist in
   * memory only for the duration of a call.
   */
  secrets: Readonly<Record<string, string>>;

  /** Scoped logger. Anything written here may end up in an operator's console. */
  logger: ConnectorLogger;

  /** Cancellation, driven by the queue's job timeout. Long calls should honour it. */
  signal?: AbortSignal;
}

export interface ConnectorLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

// Catalog types live in catalog.ts, behind the separate CatalogSource
// interface — product lookup is not a sales-channel concern.

// ---------------------------------------------------------------------------
// Outbound
// ---------------------------------------------------------------------------

/** Identifies which of our allocations a call concerns. */
export interface ListingRef {
  allocationId: string;
  /** Null before the listing exists on the platform. */
  externalListingId: string | null;
}

export interface PushListingRequest extends ListingRef {
  sku: SkuDescriptor;
  /** Decided by the core. Do not recompute. */
  quantity: number;
  /** Cents. */
  price: number;
  currency: string;
}

export interface PushListingResult {
  /** The platform's id for the listing, persisted so later calls can address it. */
  externalListingId: string;
}

export interface UpdateQuantityRequest extends ListingRef {
  /** Decided by the core. Do not recompute. */
  quantity: number;
}

export interface UpdatePriceRequest extends ListingRef {
  /** Cents. */
  price: number;
  currency: string;
}

export type DelistRequest = ListingRef;

/**
 * Stamp our identifier onto the channel's listing.
 *
 * Where it lands is the connector's business: a seller-SKU field on one
 * platform, a dedicated custom field on another. A connector that keeps it
 * outside the SKU field reports it back as `ChannelListing.hubSku`.
 *
 * `sku` is opaque to the connector: the core decides what identity to record —
 * today a TCGPlayer product id, so a rebuilt hub can re-derive its links from
 * the storefront rather than from a backup.
 *
 * Connectors must write it verbatim. Normalising it, prefixing it or truncating
 * it would break the equality the matcher depends on, and a match that is
 * `certain` today would silently degrade to a name guess tomorrow.
 */
export interface UpdateListingSkuRequest {
  externalListingId: string;
  sku: string;
}

/**
 * Publish or unpublish a listing's product.
 *
 * `onlyIfSoldOut` is the multi-variant guard, enforced by the connector against
 * the **platform's own stock numbers**: the request is a no-op (reported, not
 * silent) while any variant of the product still has stock anywhere. That is
 * deliberately the platform's answer rather than the hub's, because the product
 * may carry variants the hub does not drive, and only the platform sees them
 * all.
 */
export interface UpdateListingStatusRequest {
  externalListingId: string;
  status: 'active' | 'draft';
  /** Act only when the platform shows the listing's whole product out of stock. */
  onlyIfSoldOut?: boolean;
}

export interface UpdateListingStatusResult {
  /** False when the guard held or the product was already in that state. */
  changed: boolean;
  /** Why nothing changed, for the log. */
  reason?: string;
}

export interface ListingUrlRequest {
  externalListingId: string;
}

/**
 * Where a listing lives on the channel, for a human to open.
 *
 * `url` is the storefront page a customer sees — **null while the listing is
 * unpublished or hidden**, because the platform has no public page for it yet,
 * and inventing one would produce a link that 404s. `adminUrl` is the
 * platform's own management page for the listing, which exists regardless.
 */
export interface ListingUrlResult {
  url: string | null;
  adminUrl?: string;
  /**
   * The listing's title in the platform's own spelling, so a caller can name
   * the thing it is linking to rather than showing a bare platform id. Optional
   * because not every platform can answer it in the same read.
   */
  title?: string;
  /**
   * The barcode (UPC/EAN/GTIN) the platform holds on this listing, when it
   * says. Evidence for a human reading the page, not identity: sellers type
   * these by hand and the same code can sit on unrelated listings.
   */
  barcode?: string;
  /**
   * The seller's own code on this listing, verbatim. The core drops it when it
   * is a code this hub wrote, which tells a reader nothing they did not
   * already have — what is left is whatever the seller put there, often the
   * manufacturer's item code.
   */
  sku?: string;
}

/**
 * Replace a listing's image with the catalogue's current one.
 *
 * `imageUrl` is a URL the platform fetches and rehosts, exactly as at
 * creation. The connector replaces the listing's existing imagery rather than
 * adding alongside it — the caller has decided the old image is superseded,
 * and a gallery showing both is worse than either.
 */
export interface UpdateListingImageRequest {
  externalListingId: string;
  imageUrl: string;
}

/**
 * Add attributes to a listing that already exists.
 *
 * The counterpart to creation, for the values creation would have supplied had
 * the rules existed at the time. Distinct from `listing.push`, which carries
 * quantities and prices and nothing describing the product.
 *
 * **Additive by contract, and this is the whole safety story.** A connector
 * must add what it is given and leave everything else exactly as it found it —
 * a tag the seller applied by hand is not this hub's to remove, and on a
 * tag-driven storefront removing one silently empties a collection. Platforms
 * whose update replaces the whole set (Shopify's `productUpdate` does) must
 * therefore read the current values and write the union.
 *
 * Tags and custom fields today — which is why it is named for attributes rather
 * than tags, and note `listing.tags` is already taken by *reading* the store's
 * vocabulary. Vendor would fit the same shape without a second capability.
 */
export interface UpdateListingAttributesRequest {
  externalListingId: string;
  /** Applied verbatim, exactly as at creation. Never derived by a connector. */
  addTags: readonly string[];
  /**
   * Custom fields to fill in, applied verbatim like {@link addTags}.
   *
   * **Fill-empty-only, and the asymmetry with tags is deliberate.** A tag set is
   * a list, so adding to it cannot contradict what is there; a metafield holds
   * one value, so writing it is always a replacement. A rule that fires on the
   * game cannot know the operator hand-picked a different value for this one
   * card, so a field the listing already carries is left exactly as it is and
   * reported as such. This mirrors the catalog ingest's fill-empty-only refresh,
   * and for the same reason: last-writer-wins across sources relabels data
   * behind the operator's back.
   */
  setMetafields?: readonly ListingMetafield[];
  /**
   * A classification to apply **only if the listing has none**, for the same
   * fill-empty-only reason.
   *
   * Present because a conditional field cannot be set on a product with no
   * category at all (see {@link ListingCategory}), and an existing listing —
   * unlike one this hub created — may well have none. Ignored by a connector
   * whose platform has no such notion.
   */
  category?: string;
}

export interface UpdateListingAttributesResult {
  /**
   * What this call actually added — empty when the listing already carried
   * every one, which is the common case on a re-run and must not be reported
   * as a change.
   */
  added: readonly string[];
  /** The listing's full tag set afterwards, so a caller can show the result. */
  tags: readonly string[];
  /**
   * The custom fields this call actually wrote — the ones the listing was
   * missing. A field it already carried is absent here, whatever its value.
   */
  metafieldsSet?: readonly ListingMetafield[];
  /** Whether a {@link UpdateListingAttributesRequest.category} was applied. */
  categorySet?: boolean;
}

/**
 * Bring a listing into existence on a platform that does not have it.
 *
 * Everything a platform needs to render a product is an **input**, not
 * something the connector invents. That is the answer to the objection
 * `pushListing` raises against creating — that a product carries titles,
 * images and publication state the hub has no opinion about. The hub still has
 * no opinion; the operator supplies one.
 *
 * ## Grouping, and why the core does not send a product id
 *
 * A card is one product with a variant per condition, so creating the Lightly
 * Played copy of a card whose Near Mint copy already exists must *add a
 * variant*, not make a second product. The core knows variant ids — that is
 * what `ChannelAllocation.externalListingId` holds — and nothing else, so it
 * names a **sibling variant** it already drives and lets the connector resolve
 * whatever the platform calls the thing above it. Sending a product id would
 * mean the core storing one, which is a schema change to express something it
 * can already point at.
 */
export interface CreateListingRequest {
  /**
   * Seller SKU for the new variant, and the idempotency key.
   *
   * A connector must look this up before creating: finding it means the
   * listing already exists and its id is returned unchanged. Creating a second
   * product for a card an operator already listed is the failure this prevents,
   * and on a storefront it is visible to customers.
   */
  sku: string;
  title: string;
  description?: string;
  imageUrl?: string;
  /** Publisher or brand, where the platform models one. */
  vendor?: string;
  /** Applied verbatim. The core never derives these; see CreateListingResult. */
  tags?: readonly string[];
  /** What distinguishes variants of this product, e.g. "Condition". */
  optionName?: string;
  /** This variant's value for that option, e.g. "Near Mint". */
  optionValue?: string;
  /** Cents. Omitted leaves the platform's default, which is usually zero. */
  price?: number;
  /**
   * Custom fields to set, chosen by the operator from {@link
   * ListingMetafieldDefinition}. Applied verbatim, like tags.
   *
   * Product-owned fields are set only when a **product** is created: adding a
   * variant to a product the operator already curated must not rewrite that
   * product's description of itself.
   */
  metafields?: readonly ListingMetafield[];
  /**
   * The platform's own product classification, applied verbatim.
   *
   * Opaque to the core, like a metafield value. Usually required *by* the
   * metafields: see {@link ListingMetafieldDefinition.requiresCategory}, which
   * is where the value comes from.
   */
  category?: string;
  /**
   * A variant this hub already drives belonging to the same product.
   *
   * Present means "add a variant to whatever product this belongs to"; absent
   * means "create a new product". The core decides which, because deciding that
   * two SKUs are the same card is a catalogue judgement (rule 6).
   */
  siblingListingId?: string;
  /**
   * Sales channels to publish the product to, chosen by the operator from
   * {@link ListingPublication}. Applied verbatim, like tags and metafields.
   *
   * **Honoured only when a product is created.** Publishing is product-owned:
   * adding a variant to an already-curated product must not change which
   * channels it is on, and re-publishing a listing that already existed is not
   * this call's business. A connector without `listing.publications` ignores it.
   */
  publications?: readonly string[];
}

export interface CreateListingResult {
  /** The platform's id for the new listing, in the same space as everything else. */
  externalListingId: string;
  /** False when a variant was added to an existing product, or nothing was created. */
  createdProduct: boolean;
  /**
   * True when the SKU already existed and its listing was returned untouched.
   *
   * Distinct from `createdProduct: false`, which also covers adding a variant.
   * The core reports it so an operator re-running a selection sees "already
   * there" rather than a count that suggests work happened.
   */
  alreadyExisted: boolean;
}

/** Enough of a SKU for a connector to describe it to a platform. */
export interface SkuDescriptor {
  skuId: string;
  name: string;
  condition: string;
  printing: string;
  language: string;
  game?: string;
  setName?: string;
  /** Platform product ids we already know, keyed by source. */
  externalRefs?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Inbound
// ---------------------------------------------------------------------------

/**
 * A platform event, normalized.
 *
 * Deliberately narrow. A connector's job is to translate, not to interpret —
 * anything requiring a decision belongs in the core, where the allocation rules
 * live.
 */
export type NormalizedEvent = SaleEvent | ListingRemovedEvent;

export interface SaleEvent {
  type: 'sale';
  /** Platform listing id, which the core maps back to an allocation. */
  externalListingId: string;
  quantity: number;
  /** Platform order reference, recorded on the stock movement. */
  orderReference?: string;
  occurredAt?: Date;
  /**
   * Idempotency key. The core dedupes on it, so a replayed webhook or a
   * re-uploaded export cannot decrement stock twice. Connectors must derive it
   * deterministically — a hash of the payload is fine when the platform gives
   * no id of its own.
   */
  externalEventId: string;
  /** The platform's order id, where an event comes from an order. */
  externalOrderId?: string;
  /** Free-form attributes the order carries, as the platform reports them. */
  orderAttributes?: Record<string, string>;
}

/**
 * Which order a webhook is about, apart from what it sold. An order made of
 * custom items alone has no {@link SaleEvent}, yet may still matter.
 */
export interface OrderReference {
  externalOrderId: string;
  attributes?: Record<string, string>;
}

export interface ListingRemovedEvent {
  type: 'listing_removed';
  externalListingId: string;
  externalEventId: string;
  occurredAt?: Date;
}

// ---------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------

/** What the platform believes about a listing, for drift detection (§6). */
export interface LiveListingState {
  externalListingId: string;
  quantity: number;
  /** Cents. Omitted when the platform does not report it. */
  price?: number;
  currency?: string;
  active: boolean;
  /**
   * What the platform says this listing *is*, where it says so.
   *
   * Optional, and evidence rather than identity: the id is what links a listing
   * to the ledger, and nothing here may stand in for it. It exists for a file
   * export, where the listing's own description arrives in the same row as its
   * quantity and is the only thing that can propose a link for a listing the hub
   * has never seen. A live API read has no reason to fill it.
   */
  description?: ListingDescription;
}

/** See {@link LiveListingState.description}. */
export interface ListingDescription {
  /** The product's name as the platform spells it. */
  title: string;
  setName?: string;
  /** The number printed on a card, verbatim, where the platform gives one. */
  collectorNumber?: string;
  /**
   * The platform's grouping above a set — "Pokemon", "Deck Boxes". On a
   * marketplace whose catalogue the hub also ingests, this is the catalogue's
   * game name.
   */
  productLine?: string;
  /**
   * The platform's condition text translated into SKU vocabulary — `SEALED`,
   * `NM` — **only when it translates cleanly**. Absent rather than guessed; the
   * core treats absence as "unknown", never as a default.
   */
  condition?: string;
  printing?: string;
  language?: string;
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/**
 * A listing that already exists on the channel, for matching against inventory.
 *
 * Everything but the id is optional and *must* be treated as such. These fields
 * are evidence offered to a matcher, not a schema: platforms differ in which of
 * them they populate, and a seller can leave any of them blank. A matcher that
 * assumes `sku` is present will simply stop proposing anything on a store that
 * does not use it.
 */
export interface ChannelListing {
  /**
   * The channel's own id for this listing.
   *
   * **Must be byte-identical to what the connector's other methods use as
   * `externalListingId`.** A confirmed match writes this straight onto an
   * allocation, so an id in a different shape here than `pushListing` and
   * `updateQuantity` expect produces a link that points at nothing and fails on
   * the first sale rather than at confirmation time.
   */
  externalListingId: string;

  /** What a human would recognise it by. Usually product plus variant. */
  title: string;

  /** The seller's own code, where the platform has such a field. */
  sku?: string;
  /**
   * The code this hub stamped via `listing.sku`, when the platform keeps it
   * somewhere other than the seller-SKU field (Shopify: a variant metafield).
   *
   * Separate from `sku` so the seller's own field can hold the manufacturer's
   * item code. A connector that stamps into the SKU field itself simply leaves
   * this unset and the code arrives as `sku`, which is why readers consult both.
   */
  hubSku?: string;
  /** UPC/EAN/GTIN. Present on some sealed product and almost no singles. */
  barcode?: string;

  /** Cents, never a float. Omitted when the platform does not report it. */
  price?: number;
  currency?: string;
  /** The channel's advertised quantity, where it reports one. */
  quantity?: number;
  active?: boolean;
  /** The tags the platform files the listing under, verbatim, where it has them. */
  tags?: readonly string[];
  /**
   * Where the platform's own admin shows this listing, when it can be built from
   * what the enumeration already read. Never constructed from a guess: a link
   * that 404s reads as a broken feature, so a connector that cannot form one
   * omits it.
   */
  adminUrl?: string;
}

/** One page of {@link ChannelListing}s. */
export interface ChannelListingPage {
  listings: ChannelListing[];
  /**
   * Opaque cursor for the next page, absent on the last.
   *
   * Opaque on purpose: the core stores and returns it without interpretation,
   * so a platform can change from a page number to a keyset cursor without the
   * core caring.
   */
  nextCursor?: string;
}

export interface EnumerateListingsRequest {
  /** Absent on the first page; otherwise a cursor a previous page returned. */
  cursor?: string;
  /** A hint, not a contract — a platform may return fewer or cap it lower. */
  limit?: number;

  /**
   * Free text to narrow the page to, where the platform can.
   *
   * **Best-effort by design.** A connector whose platform has no search passes it
   * over and returns everything; the core must therefore treat the result as
   * unfiltered and never assume a returned listing matches. Filtering here is an
   * efficiency, not a correctness boundary.
   *
   * It earns its place because matching is scoped to one set while a page of a
   * real storefront is not: enumerating 100 variants of a Pokémon shop to match
   * one set produced 2 matches and 98 rows of noise, and the noise is what stops
   * a review screen being read.
   */
  search?: string;
}

/**
 * One custom field to set on a listing, written verbatim.
 *
 * **The core does not understand the value and must not try.** On Shopify a
 * `custom.game` field holds a metaobject GID — a number that means "Pokémon"
 * only inside one shop. The operator picks it from {@link
 * ListingMetafieldDefinition.choices}; the hub carries it and nothing more,
 * for the same reason it never derives a tag.
 */
export interface ListingMetafield {
  /** Which record the field belongs to. A product's fields describe the card. */
  owner: 'product' | 'variant';
  namespace: string;
  key: string;
  /** The platform's own type token, applied verbatim. */
  type: string;
  /** Already serialised for `type`, by the connector that offered it. */
  value: string;
}

/**
 * A product classification a field is restricted to.
 *
 * Shopify calls these conditional metafield definitions, and they are the
 * reason a perfectly valid-looking metafield write is rejected: `custom.game`
 * on the store this was built for applies only to "Gaming Cards", so a product
 * created with no category at all fails the constraint. The platform's own
 * words for that are "Owner subtype does not match the metafield definition's
 * constraints", which names neither the field nor the category.
 */
export interface ListingCategory {
  /** Wire value, ready to send back as {@link CreateListingRequest.category}. */
  id: string;
  /** What a human calls it — "Gaming Cards". */
  label: string;
}

export interface ListingMetafieldChoice {
  /** Wire value, ready to send back as {@link ListingMetafield.value}. */
  value: string;
  /** What a human calls it — "Pokémon", "SV08: Surging Sparks". */
  label: string;
}

/** A custom field a channel models, and what it will accept. */
export interface ListingMetafieldDefinition {
  owner: 'product' | 'variant';
  namespace: string;
  key: string;
  type: string;
  name: string;
  /**
   * The values this field accepts, when it references a fixed vocabulary.
   *
   * Absent on a free-text field. Present and empty means the vocabulary is
   * genuinely empty — distinct from {@link unavailable}, which means nobody
   * knows.
   */
  choices?: ListingMetafieldChoice[];
  /**
   * Why the vocabulary could not be read — a missing scope, usually.
   *
   * Modelled rather than swallowed because the failure is **silent** on
   * Shopify: an app without `read_metaobjects` gets `null` and no error, which
   * is indistinguishable from a store that has defined no entries. A caller
   * told "unavailable" can say so; a caller shown an empty list will conclude
   * the store has nothing.
   */
  unavailable?: string;
  /**
   * Categories the platform restricts this field to, if any.
   *
   * A listing must carry one of these for the field to be accepted. Absent
   * means unrestricted. The caller picks the category the same way it picks
   * everything else here — and where a run's chosen fields share exactly one,
   * there is nothing to pick: the constraints have already decided.
   */
  requiresCategory?: ListingCategory[];
}

export interface ListMetafieldsRequest {
  /** Most vocabulary entries to read per field. */
  limit?: number;
}

/**
 * A sales channel a product can be published to.
 *
 * The read half of `listing.publications`, the same shape as a tag or metafield
 * vocabulary: the operator picks an `id` to send back through
 * {@link CreateListingRequest.publications}, and the `name` is only there so the
 * choice is legible. `id` is opaque to the core — `gid://shopify/Publication/…`
 * on Shopify — and means nothing outside the one shop.
 */
export interface ListingPublication {
  /** Wire value, ready to send back as an entry in `CreateListingRequest.publications`. */
  id: string;
  /** What a human calls it — "Online Store", "Point of Sale". */
  name: string;
}

export interface ListPublicationsRequest {
  /** Most publications to return. A ceiling, not a page size, like `ListTagsRequest`. */
  limit?: number;
}

export interface ListTagsRequest {
  /**
   * Most tags to return. A ceiling, not a page size.
   *
   * A connector reaching it should return what it has rather than fail: a
   * truncated vocabulary is still better than none for someone choosing from a
   * list, and the caller is told nothing it could act on by an error here.
   */
  limit?: number;
}

// ---------------------------------------------------------------------------
// File transport (ADR 0002)
// ---------------------------------------------------------------------------

/** A file the operator downloads and uploads to the platform themselves. */
export interface ExportedFile {
  filename: string;
  contentType: string;
  /** Bytes, not a string — encodings and BOMs matter to the platforms consuming these. */
  content: Buffer;
}

/** A file the operator exported from the platform and uploaded to us. */
export interface ImportedFile {
  filename: string;
  content: Buffer;
}

/** How many of one listing to take off. Decided by the core, never a connector. */
export interface QuantityReduction {
  externalListingId: string;
  /** A positive whole number. */
  by: number;
}

export interface ExportListingsRequest {
  listings: Array<
    ListingRef & {
      sku: SkuDescriptor;
      /** What the core has decided this channel should be advertising. */
      quantity: number;
      /**
       * What we believe it is advertising now, written only after a successful
       * push.
       *
       * Carried alongside `quantity` because some platforms accept only a
       * *change* rather than an absolute value — TCGPlayer's CSV import has no
       * way to express "set this to 4" — so a connector may need both to say
       * anything truthful, or to decide it cannot.
       */
      listedQuantity: number;
      price: number | null;
      currency: string;
    }
  >;
}

/**
 * Outcome of parsing an operator-supplied file.
 *
 * Rows that cannot be parsed are reported rather than thrown, because a single
 * malformed line in a thousand-row export must not discard the other 999. The
 * core surfaces `problems` to the operator and processes what it got.
 */
export interface ImportResult<T> {
  records: T[];
  problems: ImportProblem[];
}

export interface ImportProblem {
  /** 1-based line number where known. */
  line?: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Draft orders (`orders.draft`)
// ---------------------------------------------------------------------------

export interface DraftOrderLine {
  /** A listing the platform already has. Absent for a custom item. */
  externalListingId?: string;
  /** What to call a custom item; ignored for a listing. */
  title?: string;
  quantity: number;
  /** Cents per unit. The price the customer was quoted, which wins over the listing's. */
  unitPrice: number;
}

export interface CreateDraftOrderRequest {
  lines: readonly DraftOrderLine[];
  /** ISO 4217. */
  currency: string;
  /**
   * The marketplace the sale came from has already taken payment — and, with it,
   * the sales tax. A connector uses this to choose whose name the draft goes
   * under and whether to charge tax again.
   */
  prepaid: boolean;
  note?: string;
  tags?: readonly string[];
  /** Carried onto the order the draft becomes, where the platform allows it. */
  attributes?: Record<string, string>;
}

export interface DraftOrderState {
  draftOrderId: string;
  /** The platform's human reference, e.g. "#D184". */
  name: string;
  /** `deleted` covers any draft the platform no longer has. */
  status: 'open' | 'completed' | 'deleted';
  /** The order the draft became, once completed. */
  orderId?: string;
  /** What was set on the draft when it was made. A copy of it keeps these. */
  attributes?: Record<string, string>;
  /** The draft's page in the platform's admin, where there is one. */
  adminUrl?: string;
}
