import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type {
  ChannelListing,
  ChannelListingPage,
  Connector,
  CreateListingRequest,
  CreateListingResult,
  Ctx,
  DelistRequest,
  EnumerateListingsRequest,
  ListMetafieldsRequest,
  ListPublicationsRequest,
  ListTagsRequest,
  ListingMetafieldChoice,
  ListingMetafieldDefinition,
  ListingPublication,
  ListingUrlRequest,
  ListingUrlResult,
  LiveListingState,
  NormalizedEvent,
  PushListingRequest,
  PushListingResult,
  UpdateListingAttributesRequest,
  UpdateListingAttributesResult,
  UpdateListingImageRequest,
  UpdateListingSkuRequest,
  UpdateListingStatusRequest,
  UpdateListingStatusResult,
  UpdatePriceRequest,
  UpdateQuantityRequest,
  CreateDraftOrderRequest,
  DraftOrderState,
  OrderReference,
} from '@hub/connector-sdk';
import {
  createShopifyClient,
  ShopifyError,
  throwOnUserErrors,
  type FetchLike,
  type ShopifyClient,
} from './client';

/**
 * Shopify connector — Admin GraphQL API (TECHNICAL_DESIGN.md §5).
 *
 * The only continuous-sync channel in v1, since TCGPlayer stopped issuing API
 * keys (ADR 0002).
 *
 * **Location scoping.** Shopify inventory is per-location: quantities are set
 * against an (inventoryItem, location) pair, and `inventory_levels/update`
 * fires per location. The core's model has one InventoryItem per SKU with no
 * location dimension (ADR 0001 §5), so this connector pins a single
 * `locationId` from config and ignores every other location on the shop. Stock
 * held elsewhere is invisible to the hub — a stated v1 limitation, not an
 * oversight.
 *
 * **What `externalListingId` holds.** A ProductVariant GID. Quantity updates
 * need the variant's *inventory item* GID instead, which this connector looks
 * up on demand rather than storing, so the core keeps one opaque id per
 * allocation and does not learn Shopify's object graph.
 */

export const SHOPIFY_CONNECTOR_KEY = 'shopify';

const HMAC_HEADER = 'x-shopify-hmac-sha256';

export interface ShopifyConnectorOptions {
  client?: ShopifyClient;
  fetch?: FetchLike;
}

export function createShopifyConnector(options: ShopifyConnectorOptions = {}): Connector {
  const client = options.client ?? createShopifyClient(options.fetch);

  const locationOf = (ctx: Ctx): string => {
    const locationId = String(ctx.config.locationId ?? '').trim();
    if (!locationId) {
      throw new Error(
        'Channel is not configured: locationId is required. Shopify tracks inventory per ' +
          'location, so the hub must be told which one it owns.',
      );
    }
    return locationId;
  };

  return {
    key: SHOPIFY_CONNECTOR_KEY,
    displayName: 'Shopify',
    description: 'Sync listings and receive orders from a Shopify store.',

    configSchema: {
      type: 'object',
      required: ['shopDomain', 'clientId', 'locationId'],
      properties: {
        shopDomain: {
          type: 'string',
          title: 'Shop domain',
          description: 'e.g. my-store.myshopify.com',
          pattern: '^[a-z0-9][a-z0-9-]*\\.myshopify\\.com$',
        },
        clientId: {
          type: 'string',
          title: 'Client ID',
          description:
            'From your app’s Settings page in the Shopify Dev Dashboard. Not a secret — it ' +
            'identifies the app, and the secret below is what proves it is you.',
        },
        locationId: {
          type: 'string',
          title: 'Location',
          description:
            'Which Shopify location this hub manages. Stock at other locations is ignored.',
        },
        pickupPaidCustomerId: {
          type: 'string',
          title: 'Customer for prepaid pickup orders',
          description:
            'Only for marketplace pickup orders. The customer’s id, from the end of their ' +
            'admin page address. These drafts are tax-exempt: the marketplace already ' +
            'collected the tax.',
          pattern: '^(gid://shopify/Customer/)?[0-9]+$',
        },
        pickupUnpaidCustomerId: {
          type: 'string',
          title: 'Customer for pay-in-store pickup orders',
          description:
            'The customer’s id. Use one that is not tax-exempt, or the counter sale will ' +
            'charge no tax.',
          pattern: '^(gid://shopify/Customer/)?[0-9]+$',
        },
      },
    },

    /**
     * Never in configSchema: the core stores these encrypted and supplies them
     * only inside Ctx.
     *
     * `clientSecret` replaced the old `accessToken` when Shopify retired legacy
     * custom apps on 1 January 2026 — there is no longer a permanent token to
     * store, only credentials to exchange for a 24-hour one (tokens.ts).
     *
     * `webhookSecret` is optional now. Webhooks an app registers are signed
     * with that app's client secret, so most deployments need only the one
     * value; it stays available for a webhook created by hand with a secret of
     * its own.
     */
    secretFields: ['clientSecret', 'webhookSecret'],

    /**
     * Only `clientSecret` is needed to run a Shopify channel. Leaving
     * `webhookSecret` in the required set told a working channel it was "not
     * connected yet", and sent operators looking in the Shopify Dev Dashboard
     * for a value that is not issued there.
     */
    optionalSecretFields: ['webhookSecret'],

    capabilities: [
      'listing.push',
      'listing.create',
      'listing.quantity',
      'listing.price',
      'listing.delist',
      'orders.webhook',
      'orders.draft',
      'reconcile',
      'listing.enumerate',
      'listing.tags',
      'listing.metafields',
      'listing.publications',
      'listing.url',
      'listing.status',
      'listing.image',
      'listing.attributes',
      'listing.sku',
    ],

    // Shopify's standard Admin API allowance is 2 requests/second sustained.
    rateLimit: { requestsPerSecond: 2, burst: 10 },

    // -----------------------------------------------------------------------
    // Outbound
    // -----------------------------------------------------------------------

    async pushListing(ctx: Ctx, req: PushListingRequest): Promise<PushListingResult> {
      if (!req.externalListingId) {
        // Still refuses to create, and the reason has not changed: a Shopify
        // product carries titles, images, SEO and publication state that a
        // `PushListingRequest` does not carry and that this connector must not
        // invent. Creation is `listing.create`, where the operator supplies
        // them — a push is for a listing that already exists.
        throw new Error(
          'This channel links to existing Shopify variants. Create the listing first — ' +
            'from the ledger, or by hand in Shopify — then set the variant id on this allocation.',
        );
      }

      await setQuantity(ctx, req.externalListingId, req.quantity);
      if (req.price !== undefined && req.price !== null) {
        await setPrice(ctx, req.externalListingId, req.price);
      }

      return { externalListingId: req.externalListingId };
    },

    /**
     * Bring a variant into existence, as a **draft**.
     *
     * Three paths, tried in this order, and the order is the safety property:
     *
     * 1. **The SKU already exists** → return that variant untouched. Creating a
     *    second product for a card the operator already listed is the failure
     *    this prevents, and unlike most mistakes here it is visible to
     *    customers. Checked first so a re-run of the same selection is a no-op
     *    rather than a duplicate.
     * 2. **A sibling variant was named** → add a variant to *its* product. This
     *    is how a card ends up as one product with a Condition option rather
     *    than one product per condition.
     * 3. **Neither** → a new product.
     *
     * `status: DRAFT` is hard-coded rather than a request field. Nothing should
     * become buyable because a background job ran, and a parameter is an
     * invitation for some future caller to pass ACTIVE.
     *
     * **Publishing is separate from status, and only on a new product.** When
     * the operator supplies `req.publications`, a newly created product is
     * attached to those sales channels — which does *not* make a draft buyable,
     * only decides where it appears once the seller makes it active. It is done
     * only in the product-create path: adding a variant to a product the
     * operator already curated must not change which channels that product is
     * on, and a listing that already existed is not this call's to republish.
     *
     * Needs `read_publications` + `write_publications` on the app, beyond the
     * scopes the rest of the connector uses.
     *
     * No quantity is set here either. Stock flows through `listing.quantity`
     * like everything else, so a listing created now and pushed a moment later
     * follows exactly one code path into the ledger's numbers (rule 5).
     * `inventoryItem.tracked` is set, because an untracked variant silently
     * ignores every quantity push that follows.
     */
    async createListing(ctx: Ctx, req: CreateListingRequest): Promise<CreateListingResult> {
      const sku = req.sku.trim();
      if (!sku) {
        // Without one there is no idempotency key, so a retry would duplicate.
        throw new Error('Refusing to create a Shopify listing with no SKU.');
      }

      const title = req.title.trim();
      if (!title) {
        throw new Error('Refusing to create a Shopify listing with no title.');
      }

      const existing = await findVariantByHubCode(ctx, sku);
      if (existing) {
        return { externalListingId: existing, createdProduct: false, alreadyExisted: true };
      }

      if (req.siblingListingId) {
        const productId = await resolveProductId(ctx, req.siblingListingId);
        const externalListingId = await addVariant(ctx, productId, req, sku);
        return { externalListingId, createdProduct: false, alreadyExisted: false };
      }

      const { productId, variantId } = await createDraftProduct(ctx, req, title);

      // Shopify has changed whether `productCreate` materialises a variant for
      // a declared option more than once, and this connector has already been
      // caught out by three schema changes in one sitting. So handle both: fill
      // in the variant it made, or create one if it made none.
      const externalListingId = variantId
        ? await fillVariant(ctx, productId, variantId, req, sku)
        : await addVariant(ctx, productId, req, sku);

      // After the variant exists, not before: a product with no variant is not
      // something to put in front of a channel, and publishing is the last thing
      // that should happen to a new product. Only on a product we just created.
      if (req.publications && req.publications.length > 0) {
        await publishProduct(ctx, productId, req.publications);
      }

      return { externalListingId, createdProduct: true, alreadyExisted: false };
    },

    async updateQuantity(ctx: Ctx, req: UpdateQuantityRequest): Promise<void> {
      requireListing(req.externalListingId);
      await setQuantity(ctx, req.externalListingId!, req.quantity);
    },

    async updatePrice(ctx: Ctx, req: UpdatePriceRequest): Promise<void> {
      requireListing(req.externalListingId);
      await setPrice(ctx, req.externalListingId!, req.price);
    },

    /**
     * Write the hub's identifier onto the variant — into the `inventory_hub.code`
     * metafield, **not** the SKU field.
     *
     * The SKU field is the seller's, and for a TCG store it is where the
     * manufacturer's item code belongs; the hub's own code used to occupy it.
     * The metafield is an `id`-type field, which Shopify keeps unique across the
     * shop and which `productVariantByIdentifier` can look up exactly. It goes
     * through `productVariantsBulkUpdate` — the mutation the price write already
     * uses, under the same `write_products` scope. The definition itself is
     * created once per store (see `hubCodeDefinitionInput`).
     *
     * Verbatim, with no normalising: the matcher's `certain` path is an equality
     * test against this value, and a connector that tidied it would quietly turn
     * tomorrow's exact match back into a name guess.
     */
    async updateListingSku(ctx: Ctx, req: UpdateListingSkuRequest): Promise<void> {
      const code = req.sku.trim();
      if (!code) {
        // An empty code would identify nothing, and Shopify would accept it.
        throw new Error('Refusing to write an empty SKU.');
      }

      const productId = await resolveProductId(ctx, req.externalListingId);

      const data = await client.request<{
        productVariantsBulkUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
      }>(ctx, SET_SKU_MUTATION, {
        productId,
        variants: [{ id: req.externalListingId, metafields: [hubCodeMetafield(code)] }],
      });

      throwOnUserErrors(data.productVariantsBulkUpdate?.userErrors, 'Setting hub code');
    },

    /**
     * Replace the product's imagery with the catalogue's current image.
     *
     * **Add first, then delete**, so the product never has zero images: a
     * failure between the two leaves both the old and new image, which a rerun
     * cleans up, while the reverse order could leave a bare product on a live
     * storefront.
     *
     * Deleting goes through `productDeleteMedia`, which the 2026-07 schema
     * marks deprecated (in favour of `fileUpdate`) but still serves — kept
     * because the replacement needs the `write_files` scope this app does not
     * carry, and a media delete is squarely a product write. Adding uses the
     * non-deprecated `productUpdate` with its `media` argument.
     */
    async updateListingImage(ctx: Ctx, req: UpdateListingImageRequest): Promise<void> {
      const imageUrl = req.imageUrl.trim();
      if (!imageUrl) {
        // Shopify would reject it anyway, but with a message naming neither
        // the listing nor the cause.
        throw new Error('Refusing to set an empty image URL.');
      }
      requireListing(req.externalListingId);

      const productId = await resolveProductId(ctx, req.externalListingId);

      const existing = await client.request<{
        product?: { media?: { nodes?: Array<{ id?: string } | null> } };
      }>(ctx, PRODUCT_MEDIA_QUERY, { id: productId });
      const oldMediaIds = (existing.product?.media?.nodes ?? [])
        .map((node) => node?.id)
        .filter((id): id is string => Boolean(id));

      const added = await client.request<{
        productUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
      }>(ctx, ADD_MEDIA_MUTATION, {
        productId,
        media: [{ originalSource: imageUrl, mediaContentType: 'IMAGE' }],
      });
      throwOnUserErrors(added.productUpdate?.userErrors, 'Adding image');

      if (oldMediaIds.length > 0) {
        const deleted = await client.request<{
          productDeleteMedia: {
            mediaUserErrors: Array<{ field?: string[]; message: string }>;
          };
        }>(ctx, DELETE_MEDIA_MUTATION, { productId, mediaIds: oldMediaIds });
        throwOnUserErrors(deleted.productDeleteMedia?.mediaUserErrors, 'Removing old images');
      }
    },

    /**
     * Publish or unpublish a variant's product.
     *
     * The `onlyIfSoldOut` guard is checked against **`product.totalInventory`**
     * — Shopify's own sum across every variant and every location — so a
     * product is only drafted when the platform itself says nothing is left
     * anywhere. That is deliberately wider than the hub's view: the product may
     * carry variants the hub does not drive, and stock at a location the hub
     * does not manage still counts as stock.
     */
    async updateListingStatus(
      ctx: Ctx,
      req: UpdateListingStatusRequest,
    ): Promise<UpdateListingStatusResult> {
      requireListing(req.externalListingId);

      const data = await client.request<{
        node: {
          product?: { id?: string; status?: string; totalInventory?: number | null };
        } | null;
      }>(ctx, LISTING_STATUS_QUERY, { id: req.externalListingId });

      const product = data.node?.product;
      if (!product?.id) {
        throw new Error(
          `Shopify variant ${req.externalListingId} has no product; it may be deleted.`,
        );
      }

      const want = req.status === 'active' ? 'ACTIVE' : 'DRAFT';
      if (product.status === want) {
        return { changed: false, reason: `already ${want}` };
      }
      // Archiving is the seller putting a product away. Nothing here brings one back.
      if (want === 'ACTIVE' && product.status === 'ARCHIVED') {
        return { changed: false, reason: 'the product is archived' };
      }

      if (req.onlyIfSoldOut) {
        const total = product.totalInventory ?? 0;
        if (total > 0) {
          return {
            changed: false,
            reason: `product still has ${total} in stock across its variants`,
          };
        }
      }

      const updated = await client.request<{
        productUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
      }>(ctx, SET_STATUS_MUTATION, { product: { id: product.id, status: want } });
      throwOnUserErrors(updated.productUpdate?.userErrors, 'Setting product status');

      return { changed: true };
    },

    /**
     * Where a variant's product lives, for a human to open.
     *
     * `onlineStoreUrl` is Shopify's own answer — it carries the store's primary
     * domain and is **null for a draft or unpublished product**, which is passed
     * through rather than papered over with a constructed URL: Shopify knows
     * whether a public page exists and a guess that 404s reads as a broken
     * feature. The admin URL always exists; `legacyResourceId` is the numeric id
     * the admin routes on.
     */
    async listingUrl(ctx: Ctx, req: ListingUrlRequest): Promise<ListingUrlResult> {
      requireListing(req.externalListingId);

      const data = await client.request<{
        node: {
          displayName?: string;
          barcode?: string | null;
          sku?: string | null;
          product?: { id?: string; legacyResourceId?: string; onlineStoreUrl?: string | null };
        } | null;
      }>(ctx, LISTING_URL_QUERY, { id: req.externalListingId });

      const product = data.node?.product;
      if (!product?.id) {
        throw new Error(
          `Shopify variant ${req.externalListingId} has no product; it may be deleted.`,
        );
      }

      const shopDomain = String(ctx.config.shopDomain ?? '').trim();
      const result: ListingUrlResult = { url: product.onlineStoreUrl ?? null };
      if (shopDomain && product.legacyResourceId) {
        result.adminUrl = `https://${shopDomain}/admin/products/${product.legacyResourceId}`;
      }
      // Verbatim, exactly as enumerateListings reports titles — including the
      // " - Default Title" suffix on a single-variant product. Tidying the
      // platform's spelling is a presentation choice, and it belongs to the
      // screen making it.
      if (data.node?.displayName) {
        result.title = data.node.displayName;
      }
      // Verbatim, and only when present — an empty string would read as a value.
      if (data.node?.barcode) result.barcode = data.node.barcode;
      if (data.node?.sku) result.sku = data.node.sku;
      return result;
    },

    /**
     * Add tags and fill in missing custom fields on a variant's product.
     *
     * `productUpdate` **replaces** the whole tag list, so this reads first and
     * writes the union. That is not an optimisation: sending only the new tags
     * would silently strip every tag the seller applied by hand, and on this
     * store every collection is a tag rule — the product would vanish from the
     * shop while still looking fine in the admin.
     *
     * Custom fields go the other way round, because a metafield holds one value
     * rather than a set: one the product already carries is left exactly as it
     * is. See {@link UpdateListingAttributesRequest.setMetafields}.
     *
     * A listing needing neither is left alone entirely: no mutation, `added:
     * []`. That makes a re-run free and keeps the caller's report honest about
     * what actually changed.
     *
     * **Product-owned fields only.** Everything the rules drive here describes
     * the card rather than the copy of it, and a variant-owned field arriving
     * is a caller bug rather than something to skip quietly — it would report a
     * field as set that was never written.
     */
    async updateListingAttributes(
      ctx: Ctx,
      req: UpdateListingAttributesRequest,
    ): Promise<UpdateListingAttributesResult> {
      requireListing(req.externalListingId);

      const wanted = req.setMetafields ?? [];
      const variantOwned = wanted.filter((field) => field.owner !== 'product');
      if (variantOwned.length > 0) {
        throw new Error(
          `Shopify can only back-fill product-level custom fields; ` +
            `${variantOwned.map((f) => `${f.namespace}.${f.key}`).join(', ')} ` +
            `${variantOwned.length === 1 ? 'is' : 'are'} variant-level.`,
        );
      }

      const current = await client.request<{
        node: {
          product?: {
            id?: string;
            tags?: string[];
            category?: { id?: string } | null;
            metafields?: { nodes?: Array<{ namespace?: string; key?: string; value?: string }> };
          };
        } | null;
      }>(ctx, LISTING_ATTRIBUTES_QUERY, { id: req.externalListingId });

      const product = current.node?.product;
      if (!product?.id) {
        throw new Error(
          `Shopify variant ${req.externalListingId} has no product; it may be deleted.`,
        );
      }

      const existing = product.tags ?? [];
      // Compared case-sensitively, deliberately: "Pokémon" and "pokemon" are
      // different tags to Shopify and select different collections, so
      // folding case here would report a tag as present that is not.
      const have = new Set(existing);
      const added = [...new Set(req.addTags)].filter((tag) => tag !== '' && !have.has(tag));

      // An empty string counts as absent: Shopify deletes a metafield set to
      // one, so a row that survives with `""` is a field with no value, and
      // treating it as present would leave the listing permanently unfillable.
      const held = new Set(
        (product.metafields?.nodes ?? [])
          .filter((node) => (node.value ?? '') !== '')
          .map((node) => `${node.namespace}.${node.key}`),
      );
      const metafieldsSet = wanted.filter((field) => !held.has(`${field.namespace}.${field.key}`));

      // Only ever to fill an absence, and only alongside a field that needs it.
      // A conditional definition applies to certain categories, so a product
      // with none satisfies no constraint — but reclassifying a product the
      // operator already categorised is not this call's business.
      const categorySet = metafieldsSet.length > 0 && !product.category?.id && !!req.category;

      const tags = [...existing, ...added];
      if (added.length === 0 && metafieldsSet.length === 0) {
        return { added: [], tags: existing, metafieldsSet: [], categorySet: false };
      }

      const result = await client.request<{
        productUpdate: {
          product?: { tags?: string[] };
          userErrors: Array<{ field?: string[] | null; message: string }>;
        };
      }>(ctx, UPDATE_ATTRIBUTES_MUTATION, {
        input: {
          id: product.id,
          ...(added.length > 0 ? { tags } : {}),
          ...(metafieldsSet.length > 0
            ? {
                metafields: metafieldsSet.map(({ namespace, key, type, value }) => ({
                  namespace,
                  key,
                  type,
                  value,
                })),
              }
            : {}),
          ...(categorySet ? { category: toTaxonomyGid(req.category!) } : {}),
        },
      });

      try {
        throwOnUserErrors(result.productUpdate?.userErrors, 'Updating listing attributes');
      } catch (error) {
        // Shopify's own words are "Owner subtype does not match the metafield
        // definition's constraints", which names neither the field nor the
        // cause. The same hint `createDraftProduct` carries, and reachable here
        // for the opposite reason: this product has a category, and it is not
        // one the definition allows.
        const message = error instanceof Error ? error.message : String(error);
        if (metafieldsSet.length > 0 && message.includes('Owner subtype')) {
          throw new Error(
            `${message} — ${metafieldsSet.map((f) => `${f.namespace}.${f.key}`).join(', ')} ` +
              (product.category?.id
                ? `may not apply to this product's category (${product.category.id}), which ` +
                  `is left as the operator set it.`
                : `may be restricted to a category, and this product has none. See ` +
                  `requiresCategory on the field from listMetafields.`),
            { cause: error },
          );
        }
        throw error;
      }

      return {
        added,
        tags: result.productUpdate.product?.tags ?? tags,
        metafieldsSet,
        categorySet,
      };
    },

    /**
     * Delisting sets the advertised quantity to zero rather than deleting
     * anything. §6 is explicit that we never destroy channel-side state; the
     * seller's product, its reviews and its URL are theirs to remove.
     */
    async delist(ctx: Ctx, req: DelistRequest): Promise<void> {
      requireListing(req.externalListingId);
      await setQuantity(ctx, req.externalListingId!, 0);
    },

    // -----------------------------------------------------------------------
    // Inbound
    // -----------------------------------------------------------------------

    /**
     * Verify Shopify's HMAC over the byte-exact raw body.
     *
     * The body must not be parsed or re-serialized first: JSON round-tripping
     * changes whitespace and key order, and the digest then never matches.
     */
    verifyWebhook(ctx: Ctx, headers: Record<string, string>, rawBody: Buffer): boolean {
      // Shopify signs an app's webhooks with that app's client secret, so a
      // deployment that registered them through the app needs nothing more.
      // An explicit webhookSecret still wins, for a subscription created by
      // hand with a secret of its own.
      const secret = ctx.secrets.webhookSecret || ctx.secrets.clientSecret;
      if (!secret) return false;

      const presented = headers[HMAC_HEADER] ?? headers[HMAC_HEADER.toLowerCase()];
      if (!presented) return false;

      const expected = createHmac('sha256', secret).update(rawBody).digest();

      let actual: Buffer;
      try {
        actual = Buffer.from(presented, 'base64');
      } catch {
        return false;
      }

      // Length check first: timingSafeEqual throws on a mismatch.
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },

    /**
     * Translate an `orders/create` payload into sale events.
     *
     * One event per line item. The idempotency key is derived from the order
     * and line ids so Shopify's redeliveries — which are routine — cannot
     * decrement stock twice.
     */
    parseWebhook(_ctx: Ctx, rawBody: Buffer): NormalizedEvent[] {
      const order = JSON.parse(rawBody.toString('utf8')) as ShopifyOrder;
      if (!order?.line_items?.length) return [];

      const orderId = String(order.admin_graphql_api_id ?? order.id ?? '');
      const externalOrderId = orderGid(order);
      const orderAttributes = noteAttributes(order);
      const occurredAt = order.created_at ? new Date(order.created_at) : undefined;

      const events: NormalizedEvent[] = [];

      for (const [index, line] of order.line_items.entries()) {
        const variantGid =
          line.admin_graphql_api_variant_id ??
          (line.variant_id ? `gid://shopify/ProductVariant/${line.variant_id}` : null);

        // A line with no variant is a custom or deleted item. It cannot map to
        // an allocation, so skipping it is correct — inventing a listing id
        // would decrement the wrong SKU.
        if (!variantGid || !line.quantity || line.quantity <= 0) continue;

        events.push({
          type: 'sale',
          externalListingId: variantGid,
          quantity: line.quantity,
          orderReference: String(order.name ?? order.id ?? ''),
          occurredAt,
          externalEventId: eventId(orderId, line.id ?? index, variantGid),
          ...(externalOrderId ? { externalOrderId } : {}),
          ...(Object.keys(orderAttributes).length > 0 ? { orderAttributes } : {}),
        });
      }

      return events;
    },

    describeOrder(_ctx: Ctx, rawBody: Buffer): OrderReference | null {
      const order = JSON.parse(rawBody.toString('utf8')) as ShopifyOrder;
      // Every order has lines; a product webhook has none, though it has an id.
      if (!order?.line_items?.length) return null;
      const externalOrderId = orderGid(order);
      if (!externalOrderId) return null;
      const attributes = noteAttributes(order);
      return {
        externalOrderId,
        ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
      };
    },

    // -----------------------------------------------------------------------
    // Draft orders
    // -----------------------------------------------------------------------

    /**
     * A sale taken on a marketplace, waiting to be collected here.
     *
     * The quoted price is applied to every line, listing or custom, so the
     * counter charges what the customer was told. No stock is reserved, and the
     * hub takes none until the order is checked out.
     *
     * Needs `write_draft_orders`, beyond the scopes the rest of the connector
     * uses.
     */
    async createDraftOrder(ctx: Ctx, req: CreateDraftOrderRequest): Promise<DraftOrderState> {
      const customerId = pickupCustomerOf(ctx, req.prepaid);
      const lineItems = req.lines.map((line) => {
        const price = { amount: centsToPrice(line.unitPrice), currencyCode: req.currency };
        return line.externalListingId
          ? { variantId: line.externalListingId, quantity: line.quantity, priceOverride: price }
          : {
              title: line.title ?? 'Item',
              quantity: line.quantity,
              originalUnitPriceWithCurrency: price,
            };
      });

      const data = await draftCall(() =>
        client.request<{
          draftOrderCreate: {
            draftOrder: DraftOrderNode | null;
            userErrors: Array<{ field?: string[]; message: string }>;
          };
        }>(ctx, DRAFT_ORDER_CREATE, {
          input: {
            purchasingEntity: { customerId },
            // Set both ways rather than inherited: the customer's own exemption
            // still applies on top of this.
            taxExempt: req.prepaid,
            ...(req.note ? { note: req.note } : {}),
            ...(req.tags?.length ? { tags: [...req.tags] } : {}),
            ...(req.attributes
              ? {
                  customAttributes: Object.entries(req.attributes).map(([key, value]) => ({
                    key,
                    value,
                  })),
                }
              : {}),
            lineItems,
          },
        }),
      );

      throwOnUserErrors(data.draftOrderCreate?.userErrors, 'Creating draft order');
      const draft = data.draftOrderCreate?.draftOrder;
      if (!draft) throw new ShopifyError('Shopify created no draft order.');
      return draftState(ctx, draft);
    },

    async completeDraftOrder(ctx: Ctx, draftOrderId: string): Promise<DraftOrderState> {
      const data = await draftCall(() =>
        client.request<{
          draftOrderComplete: {
            draftOrder: DraftOrderNode | null;
            userErrors: Array<{ field?: string[]; message: string }>;
          };
        }>(ctx, DRAFT_ORDER_COMPLETE, { id: draftOrderId }),
      );

      throwOnUserErrors(data.draftOrderComplete?.userErrors, 'Completing draft order');
      const draft = data.draftOrderComplete?.draftOrder;
      if (!draft) throw new ShopifyError('Shopify returned no completed draft order.');
      return draftState(ctx, draft);
    },

    async deleteDraftOrder(ctx: Ctx, draftOrderId: string): Promise<void> {
      const data = await draftCall(() =>
        client.request<{
          draftOrderDelete: { userErrors: Array<{ field?: string[]; message: string }> };
        }>(ctx, DRAFT_ORDER_DELETE, { input: { id: draftOrderId } }),
      );
      throwOnUserErrors(data.draftOrderDelete?.userErrors, 'Deleting draft order');
    },

    async getDraftOrders(ctx: Ctx, draftOrderIds: readonly string[]): Promise<DraftOrderState[]> {
      if (draftOrderIds.length === 0) return [];
      const data = await draftCall(() =>
        client.request<{ nodes: Array<DraftOrderNode | null> }>(ctx, DRAFT_ORDERS_QUERY, {
          ids: [...draftOrderIds],
        }),
      );

      // `nodes` answers in the order asked, with null for anything gone.
      return draftOrderIds.map((id, index) => {
        const node = data.nodes?.[index];
        return node?.id ? draftState(ctx, node) : { draftOrderId: id, name: '', status: 'deleted' };
      });
    },

    async findDraftOrders(ctx: Ctx, request: { tag: string }): Promise<DraftOrderState[]> {
      const data = await draftCall(() =>
        client.request<{ draftOrders: { nodes: DraftOrderNode[] } }>(ctx, DRAFT_ORDERS_BY_TAG, {
          query: `tag:"${escapeSearchValue(request.tag)}"`,
        }),
      );
      return (data.draftOrders?.nodes ?? []).map((node) => draftState(ctx, node));
    },

    // -----------------------------------------------------------------------
    // Reconciliation
    // -----------------------------------------------------------------------

    /**
     * Fetch live quantities for the pinned location.
     *
     * Variants Shopify does not return are omitted rather than reported as
     * quantity zero: a fabricated zero reads as drift and would raise an alert
     * about a listing that may simply have been deleted in Shopify.
     */
    async fetchLiveState(ctx: Ctx, externalListingIds: string[]): Promise<LiveListingState[]> {
      if (externalListingIds.length === 0) return [];

      const locationId = locationOf(ctx);
      const data = await client.request<{ nodes: Array<VariantNode | null> }>(
        ctx,
        LIVE_STATE_QUERY,
        { ids: externalListingIds },
      );

      const states: LiveListingState[] = [];

      for (const node of data.nodes ?? []) {
        if (!node?.id) continue;

        const level = node.inventoryItem?.inventoryLevels?.nodes?.find(
          (l) => l.location?.id === locationId,
        );

        // No level at our location means Shopify is not stocking it there. That
        // is distinct from "zero on hand" and is left out.
        if (!level) continue;

        const available = level.quantities?.find((q) => q.name === 'available')?.quantity;

        states.push({
          externalListingId: node.id,
          quantity: available ?? 0,
          price: node.price ? priceToCents(node.price) : undefined,
          currency: 'USD',
          active: node.inventoryItem?.tracked !== false,
        });
      }

      return states;
    },

    // -----------------------------------------------------------------------
    // Discovery
    // -----------------------------------------------------------------------

    /**
     * Walk the store's product variants so they can be matched to inventory.
     *
     * **Deliberately does not report quantity.** Fetching inventory levels for
     * every variant on a page would multiply the query cost by the page size and
     * run into Shopify's calculated-cost limit on any real catalogue — and
     * matching does not need it. Quantity for a listing we already know about is
     * what `fetchLiveState` is for; this answers the different question of what
     * exists at all.
     *
     * `sku` and `barcode` are carried because they are the only fields that can
     * make a match *certain* rather than probable. Most TCG stores populate
     * neither, so both are optional and the matcher treats them as evidence.
     */
    async enumerateListings(ctx: Ctx, req: EnumerateListingsRequest): Promise<ChannelListingPage> {
      // Shopify caps a connection page at 250. Asking for more is an error
      // rather than a truncation, so it is clamped here instead.
      const first = Math.min(Math.max(req.limit ?? 100, 1), 250);

      const data = await client.request<{
        productVariants?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string };
          nodes?: Array<EnumeratedVariantNode | null>;
        };
      }>(ctx, ENUMERATE_LISTINGS_QUERY, {
        first,
        after: req.cursor ?? null,
        // Shopify's own full-text search over variants. Best-effort: it narrows
        // the page, and the core does not rely on it having done so.
        query: req.search?.trim() ? req.search.trim() : null,
      });

      const connection = data.productVariants;
      const listings: ChannelListing[] = [];

      for (const node of connection?.nodes ?? []) {
        // A variant with no id cannot be linked to anything, and a placeholder
        // would be worse than an omission — it would be confirmable.
        if (!node?.id) continue;

        const listing: ChannelListing = {
          externalListingId: node.id,
          // `displayName` is already "Product - Variant", which is what the
          // operator is being asked to recognise.
          title: node.displayName ?? node.product?.title ?? node.title ?? node.id,
        };

        if (node.sku) listing.sku = node.sku;
        if (node.hubCode?.value) listing.hubSku = node.hubCode.value;
        if (node.barcode) listing.barcode = node.barcode;
        if (node.product?.tags) listing.tags = node.product.tags;

        if (node.price) {
          listing.price = priceToCents(node.price);
          listing.currency = 'USD';
        }

        // Shopify's product status, not our allocation status: a draft or
        // archived product is not on sale, and proposing it as a live listing
        // would invite the operator to link stock to something no one can buy.
        if (node.product?.status) listing.active = node.product.status === 'ACTIVE';

        // The admin page for this variant, from ids this page already read — no
        // extra request per listing. Both numeric ids or nothing: a half-built
        // path would land somewhere other than the item.
        const shopDomain = String(ctx.config.shopDomain ?? '').trim();
        if (shopDomain && node.product?.legacyResourceId && node.legacyResourceId) {
          listing.adminUrl = `https://${shopDomain}/admin/products/${node.product.legacyResourceId}/variants/${node.legacyResourceId}`;
        }

        listings.push(listing);
      }

      const cursor = connection?.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : undefined;

      // Only when there is genuinely another page *and* a cursor to ask with.
      // Returning a cursor on the last page walks the caller in circles.
      return cursor ? { listings, nextCursor: cursor } : { listings };
    },

    /**
     * Every tag the store's products already carry.
     *
     * Paginated internally rather than by the caller, because a partial
     * vocabulary is a trap: the operator picks from what they are shown, and a
     * tag missing from the list looks exactly like a tag the store does not
     * use. `productTags` is a plain string connection, so a few hundred tags
     * cost a handful of cheap requests.
     *
     * Returned as Shopify spells them. `Pokémon` and `Pokemon` are two
     * different tags here and only one of them is wired to a collection, so
     * normalising would quietly offer the wrong one.
     */
    async listTags(ctx: Ctx, req: ListTagsRequest): Promise<string[]> {
      // High, because a store passes a few hundred tags quickly and one cut off
      // the end looks exactly like a tag the store does not use.
      const ceiling = Math.max(req.limit ?? 10_000, 1);
      const tags: string[] = [];
      let cursor: string | null = null;

      while (tags.length < ceiling) {
        const first = Math.min(ceiling - tags.length, 250);

        const data: {
          productTags?: {
            pageInfo?: { hasNextPage?: boolean; endCursor?: string };
            edges?: Array<{ node?: string | null } | null>;
          };
        } = await client.request(ctx, PRODUCT_TAGS_QUERY, { first, after: cursor });

        for (const edge of data.productTags?.edges ?? []) {
          if (edge?.node) tags.push(edge.node);
        }

        const pageInfo = data.productTags?.pageInfo;
        if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
        cursor = pageInfo.endCursor;
      }

      return tags;
    },

    /**
     * The custom fields this shop models, and what each will accept.
     *
     * ## Three queries, because the obvious one is out of reach
     *
     * A metafield definition names its vocabulary as a
     * `metaobject_definition_id` validation, and turning that into the `type`
     * string `metaobjects()` wants needs `read_metaobject_definitions`. That is
     * a second scope for one string, so it is not used. The type is discovered
     * instead from **a product that already carries the field** — which needs
     * only `read_metaobjects`, and has the side benefit that a field no product
     * uses is reported as unresolved rather than guessed at.
     *
     * ## The silence this exists to break
     *
     * Without `read_metaobjects` Shopify answers `null` and **no error** —
     * indistinguishable from a shop that has defined no entries. Every failure
     * below therefore becomes an `unavailable` reason naming the scope, never
     * an empty `choices`.
     */
    async listMetafields(
      ctx: Ctx,
      req: ListMetafieldsRequest,
    ): Promise<ListingMetafieldDefinition[]> {
      const perVocabulary = Math.min(Math.max(req.limit ?? 250, 1), 250);

      const owners = [
        { owner: 'product' as const, ownerType: 'PRODUCT' },
        { owner: 'variant' as const, ownerType: 'PRODUCTVARIANT' },
      ];

      const definitions: ListingMetafieldDefinition[] = [];
      for (const { owner, ownerType } of owners) {
        const data = await client.request<{
          metafieldDefinitions?: { nodes?: MetafieldDefinitionNode[] };
        }>(ctx, METAFIELD_DEFINITIONS_QUERY, { ownerType });

        for (const node of data.metafieldDefinitions?.nodes ?? []) {
          if (!node?.namespace || !node.key || !node.type?.name) continue;

          const definition: ListingMetafieldDefinition = {
            owner,
            namespace: node.namespace,
            key: node.key,
            type: node.type.name,
            name: node.name ?? `${node.namespace}.${node.key}`,
          };

          // A conditional definition applies only to certain product
          // categories, and a product carrying none satisfies no constraint at
          // all — which is why writing `custom.game` to a freshly created
          // product is rejected until a category is set.
          if (node.constraints?.key === 'category') {
            const ids = (node.constraints.values?.nodes ?? [])
              .map((entry) => entry?.value)
              .filter((value): value is string => Boolean(value))
              .map(toTaxonomyGid);

            if (ids.length > 0) definition.requiresCategory = ids.map((id) => ({ id, label: id }));
          }

          definitions.push(definition);
        }
      }

      await labelCategories(ctx, definitions);

      const referenceTypes = await discoverMetaobjectTypes(
        ctx,
        definitions.filter((d) => d.type.includes('metaobject_reference')),
      );
      const vocabularies = new Map<string, ListingMetafieldChoice[] | undefined>();

      for (const definition of definitions) {
        if (!definition.type.includes('metaobject_reference')) continue;

        const metaobjectType = referenceTypes.get(`${definition.namespace}.${definition.key}`);
        if (!metaobjectType) {
          definition.unavailable =
            'No product uses this field yet, so its vocabulary could not be found. Set it by ' +
            'hand on one product first.';
          continue;
        }

        if (!vocabularies.has(metaobjectType)) {
          vocabularies.set(
            metaobjectType,
            await readVocabulary(ctx, metaobjectType, perVocabulary),
          );
        }

        const entries = vocabularies.get(metaobjectType);
        if (!entries) {
          definition.unavailable =
            `This shop did not return the "${metaobjectType}" entries this field references. ` +
            'The app usually needs the read_metaobjects scope.';
          continue;
        }

        // A list-typed field takes a JSON array, a single-valued one takes the
        // id bare. Serialised here so the core can hand the value straight back
        // without knowing which it is.
        const isList = definition.type.startsWith('list.');
        definition.choices = entries.map((entry) => ({
          label: entry.label,
          value: isList ? JSON.stringify([entry.value]) : entry.value,
        }));
      }

      return definitions;
    },

    /**
     * The sales channels this shop can publish a product to.
     *
     * A store has a handful — "Online Store", "Point of Sale", maybe a few
     * marketplaces — so unlike tags this needs no pagination beyond a generous
     * first page. Returned as `{ id, name }` for the operator to pick from; the
     * id is the publication GID `publishProduct` sends back.
     *
     * Needs `read_publications`. Without it Shopify errors rather than returning
     * an empty list, so the caller sees a real failure to act on rather than a
     * silently short list.
     */
    async listPublications(ctx: Ctx, req: ListPublicationsRequest): Promise<ListingPublication[]> {
      const first = Math.min(Math.max(req.limit ?? 50, 1), 250);

      const data = await client.request<{
        publications?: { nodes?: Array<{ id?: string; name?: string } | null> };
      }>(ctx, PUBLICATIONS_QUERY, { first });

      const publications: ListingPublication[] = [];
      for (const node of data.publications?.nodes ?? []) {
        if (node?.id && node.name) publications.push({ id: node.id, name: node.name });
      }
      return publications;
    },
  };

  // -------------------------------------------------------------------------

  /**
   * Set the advertised quantity at the pinned location.
   *
   * The hub is the source of truth (§2): it states what the quantity is rather
   * than adjusting by a delta, so a missed webhook self-corrects on the next
   * push instead of compounding forever.
   *
   * **This reads before it writes, because Shopify now requires it.**
   * `InventoryQuantityInput.changeFromQuantity` is typed as nullable but
   * rejected at runtime when absent — it replaced the old
   * `ignoreCompareQuantity: true` flag, turning an opt-out into a mandatory
   * compare-and-swap. So the current value has to be read first and handed back
   * as "what I believe you have".
   *
   * That is a better bargain than it looks. The CAS is genuine optimistic
   * concurrency against Shopify: if a customer buys between our read and our
   * write, the set is refused rather than silently overwriting a sale that has
   * already happened. Retrying re-reads, so the second attempt writes against
   * the quantity that sale left behind.
   */
  async function setQuantity(ctx: Ctx, variantGid: string, quantity: number): Promise<void> {
    const locationId = locationOf(ctx);

    // Two attempts. A compare failure means someone else moved the number
    // between our read and our write, and a fresh read is exactly what fixes
    // it; a second failure means contention worth backing off from rather than
    // hammering, which the queue does better than a loop here.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { inventoryItemId, available } = await resolveInventoryState(ctx, variantGid);

      // Already correct. Shopify would refuse a no-op set as a compare failure
      // on some paths, and skipping is honest either way.
      if (available === quantity) return;

      const data = await client.request<{
        inventorySetQuantities: { userErrors: Array<{ field?: string[]; message: string }> };
      }>(ctx, SET_QUANTITY_MUTATION, {
        input: {
          name: 'available',
          reason: 'correction',
          quantities: [{ inventoryItemId, locationId, quantity, changeFromQuantity: available }],
        },
        /**
         * A fresh key per attempt, not a hash of the operation.
         *
         * A deterministic key would let Shopify replay an earlier result for an
         * identical later push — set 6-from-7 today, and a genuinely new
         * 6-from-7 tomorrow would be swallowed while the key is still in their
         * retention window. That is a silent no-op on someone's stock.
         *
         * The protection a stable key would buy is already covered: every
         * attempt re-reads first, so a request Shopify applied but whose
         * response we lost is caught by the `available === quantity` check
         * above and skipped rather than repeated.
         */
        key: randomUUID(),
      });

      const userErrors = data.inventorySetQuantities?.userErrors ?? [];
      const staleCompare = userErrors.some((e) =>
        /changeFromQuantity|compare|stale|does not match/i.test(e.message),
      );

      if (staleCompare && attempt === 1) {
        ctx.logger.warn(
          `Shopify's quantity moved while pushing ${variantGid}; re-reading and retrying once.`,
        );
        continue;
      }

      throwOnUserErrors(userErrors, 'Setting quantity');
      return;
    }
  }

  async function setPrice(ctx: Ctx, variantGid: string, cents: number): Promise<void> {
    const productId = await resolveProductId(ctx, variantGid);

    const data = await client.request<{
      productVariantsBulkUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
    }>(ctx, SET_PRICE_MUTATION, {
      productId,
      variants: [{ id: variantGid, price: centsToPrice(cents) }],
    });

    throwOnUserErrors(data.productVariantsBulkUpdate?.userErrors, 'Setting price');
  }

  /**
   * The inventory item behind a variant, plus what Shopify currently shows at
   * our location.
   *
   * Both come from one query because the mandatory compare-and-swap needs them
   * together, and reading them separately would open a window between the two
   * in which the number could move — the very race the compare exists to catch.
   */
  async function resolveInventoryState(
    ctx: Ctx,
    variantGid: string,
  ): Promise<{ inventoryItemId: string; available: number }> {
    const locationId = locationOf(ctx);

    const data = await client.request<{ node: VariantNode | null }>(ctx, VARIANT_QUERY, {
      id: variantGid,
    });

    const inventoryItemId = data.node?.inventoryItem?.id;
    if (!inventoryItemId) {
      throw new Error(`Shopify variant ${variantGid} has no inventory item; it may be deleted.`);
    }

    const level = data.node?.inventoryItem?.inventoryLevels?.nodes?.find(
      (l) => l.location?.id === locationId,
    );

    if (!level) {
      throw new Error(
        `Shopify variant ${variantGid} is not stocked at location ${locationId}. Enable that ` +
          `location for the product, or point this channel at the location that holds it.`,
      );
    }

    // Absent is genuinely zero here, unlike in fetchLiveState: Shopify has told
    // us the item is stocked at this location, so a missing `available` is the
    // count rather than an unanswered question.
    const available = level.quantities?.find((q) => q.name === 'available')?.quantity ?? 0;

    return { inventoryItemId, available };
  }

  /**
   * The variant carrying this SKU, or undefined.
   *
   * The idempotency check for creation. Shopify's variant search takes
   * `sku:<value>`, and our codes contain colons — which that syntax also uses
   * as a field separator — so the value is quoted. Without the quotes
   * `sku:tcgcsv:704143:SEALED:NORMAL:EN` parses as a field named `tcgcsv` and
   * matches nothing, which would read as "not there" and duplicate the product.
   */
  async function findVariantByHubCode(ctx: Ctx, code: string): Promise<string | undefined> {
    // The exact lookup on the unique metafield. Absent the definition Shopify
    // refuses the query outright, which is a store that has not been set up for
    // this yet — not a reason to fail creation, so fall through to the old
    // check, which still finds listings stamped before the move.
    try {
      const found = await client.request<{
        productVariantByIdentifier?: { id?: string } | null;
      }>(ctx, FIND_VARIANT_BY_HUB_CODE_QUERY, {
        namespace: HUB_CODE_NAMESPACE,
        key: HUB_CODE_KEY,
        value: code,
      });
      const id = found.productVariantByIdentifier?.id;
      if (id) return id;
    } catch (error) {
      if (!/metafield definition/i.test(error instanceof Error ? error.message : '')) {
        throw error;
      }
    }

    return findVariantBySku(ctx, code);
  }

  async function findVariantBySku(ctx: Ctx, sku: string): Promise<string | undefined> {
    const data = await client.request<{
      productVariants: { nodes: Array<{ id?: string; sku?: string | null }> };
    }>(ctx, FIND_VARIANT_BY_SKU_QUERY, { query: `sku:"${escapeSearchValue(sku)}"` });

    // Shopify's search is not an exact-match engine, so the equality is
    // re-checked here rather than trusted. A near-match returned as an exact
    // one would hand back somebody else's variant to be linked.
    return data.productVariants?.nodes?.find((node) => node.sku === sku)?.id;
  }

  async function createDraftProduct(
    ctx: Ctx,
    req: CreateListingRequest,
    title: string,
  ): Promise<{ productId: string; variantId?: string }> {
    const product: Record<string, unknown> = { title, status: 'DRAFT' };

    // Set before the metafields below, because most of them depend on it: a
    // conditional definition applies only to certain categories, and a product
    // with none satisfies no constraint.
    //
    // Normalised through `toTaxonomyGid`: `ProductCreateInput.category` wants a
    // GID, but the value can arrive as the bare handle a constraint yields
    // (`ae-2-2-3-2`) — which `productCreate` rejects as an "Invalid global id".
    // `toTaxonomyGid` is idempotent, so a value already a GID passes through.
    if (req.category) product.category = toTaxonomyGid(req.category);

    if (req.description) product.descriptionHtml = req.description;
    if (req.vendor) product.vendor = req.vendor;
    // Verbatim, and only when given. The core never derives these: the
    // operator's collections are all smart collections keyed on a single tag,
    // so a tag this hub invented would put the product in no collection at all
    // — present in the admin, invisible in the shop.
    if (req.tags && req.tags.length > 0) product.tags = [...req.tags];
    // Product-owned fields only, and only here — `addVariant` deliberately does
    // not set them, because a product the operator already curated must not
    // have its description of itself rewritten by adding a variant to it.
    const productMetafields = metafieldsFor(req, 'product');
    if (productMetafields) product.metafields = productMetafields;
    if (req.optionName && req.optionValue) {
      product.productOptions = [{ name: req.optionName, values: [{ name: req.optionValue }] }];
    }

    const variables: Record<string, unknown> = { product };
    if (req.imageUrl)
      variables.media = [{ originalSource: req.imageUrl, mediaContentType: 'IMAGE' }];

    const data = await client.request<{
      productCreate: {
        product?: { id?: string; variants?: { nodes?: Array<{ id?: string }> } };
        userErrors: Array<{ field?: string[]; message: string }>;
      };
    }>(ctx, CREATE_PRODUCT_MUTATION, variables);

    try {
      throwOnUserErrors(data.productCreate?.userErrors, 'Creating product');
    } catch (error) {
      // Shopify's own words for a failed conditional metafield are "Owner
      // subtype does not match the metafield definition's constraints", which
      // names neither the field nor the category and reads like a bug in the
      // caller. Seen live, on the first real attempt to set `custom.game`.
      const message = error instanceof Error ? error.message : String(error);
      if (!req.category && productMetafields && message.includes('Owner subtype')) {
        throw new Error(
          `${message} — this product has no category, and a metafield definition may be ` +
            `restricted to one. See requiresCategory on the field from listMetafields.`,
          // The hint replaces Shopify's wording in the message; `cause` keeps
          // the original, including any other userErrors it carried.
          { cause: error },
        );
      }
      throw error;
    }

    const productId = data.productCreate?.product?.id;
    if (!productId) {
      throw new Error('Shopify reported no product after productCreate; nothing was linked.');
    }

    const variantId = data.productCreate.product?.variants?.nodes?.[0]?.id;
    return variantId ? { productId, variantId } : { productId };
  }

  /**
   * Publish a product to the given sales channels.
   *
   * `publishablePublish` attaches the product to each publication. On a draft
   * this is a no-op for the customer — visibility still waits on the product
   * being made active — but it means the operator does not have to set the
   * channels by hand afterwards.
   *
   * Ids are passed verbatim: they are `gid://shopify/Publication/…` the operator
   * picked from {@link listPublications}, and the connector no more validates one
   * than it validates a metaobject id.
   */
  async function publishProduct(
    ctx: Ctx,
    productId: string,
    publicationIds: readonly string[],
  ): Promise<void> {
    const data = await client.request<{
      publishablePublish: { userErrors: Array<{ field?: string[]; message: string }> };
    }>(ctx, PUBLISH_MUTATION, {
      id: productId,
      input: publicationIds.map((publicationId) => ({ publicationId })),
    });

    throwOnUserErrors(data.publishablePublish?.userErrors, 'Publishing product');
  }

  /** Add a variant to an existing product. */
  async function addVariant(
    ctx: Ctx,
    productId: string,
    req: CreateListingRequest,
    sku: string,
  ): Promise<string> {
    const variant: Record<string, unknown> = {
      inventoryItem: { tracked: true },
    };

    if (req.price !== undefined) variant.price = centsToPrice(req.price);
    if (req.optionName && req.optionValue) {
      variant.optionValues = [{ optionName: req.optionName, name: req.optionValue }];
    }
    if (req.imageUrl) variant.mediaSrc = [req.imageUrl];

    variant.metafields = [...(metafieldsFor(req, 'variant') ?? []), hubCodeMetafield(sku)];

    const data = await client.request<{
      productVariantsBulkCreate: {
        productVariants?: Array<{ id?: string }>;
        userErrors: Array<{ field?: string[]; message: string }>;
      };
    }>(ctx, CREATE_VARIANT_MUTATION, { productId, variants: [variant] });

    throwOnUserErrors(data.productVariantsBulkCreate?.userErrors, 'Creating variant');

    const id = data.productVariantsBulkCreate?.productVariants?.[0]?.id;
    if (!id) {
      throw new Error('Shopify reported no variant after productVariantsBulkCreate.');
    }
    return id;
  }

  /**
   * Put the SKU and price onto a variant `productCreate` made for us.
   *
   * `optionValues` is deliberately not sent: the variant already holds the
   * option value the product was created with, and restating it here is how a
   * second option value gets created by accident.
   */
  async function fillVariant(
    ctx: Ctx,
    productId: string,
    variantId: string,
    req: CreateListingRequest,
    sku: string,
  ): Promise<string> {
    const variant: Record<string, unknown> = {
      id: variantId,
      inventoryItem: { tracked: true },
    };
    if (req.price !== undefined) variant.price = centsToPrice(req.price);

    variant.metafields = [...(metafieldsFor(req, 'variant') ?? []), hubCodeMetafield(sku)];

    const data = await client.request<{
      productVariantsBulkUpdate: { userErrors: Array<{ field?: string[]; message: string }> };
    }>(ctx, SET_SKU_MUTATION, { productId, variants: [variant] });

    throwOnUserErrors(data.productVariantsBulkUpdate?.userErrors, 'Setting SKU on new variant');
    return variantId;
  }

  /**
   * Which metaobject type each reference field points at, learned from use.
   *
   * **One product that carries the field, per field, asked for by name.** The
   * first version sampled the fifty most recently updated products and read
   * whatever they happened to have, which resolved `custom.game` (on 434 of
   * this shop's 875 products) and silently missed `shopify.rarity` (on 18) —
   * reporting a field in real use as one nobody uses. Sampling makes the answer
   * depend on luck; `metafields.<namespace>.<key>:*` asks the question directly.
   *
   * Batched through GraphQL aliases so a shop with twenty reference fields
   * costs one round trip rather than twenty. {@link OWNER_LOOKUP_BATCH} keeps a
   * single request inside Shopify's calculated-cost budget.
   */
  async function discoverMetaobjectTypes(
    ctx: Ctx,
    fields: ReadonlyArray<{ namespace: string; key: string }>,
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();

    for (let i = 0; i < fields.length; i += OWNER_LOOKUP_BATCH) {
      const batch = fields.slice(i, i + OWNER_LOOKUP_BATCH);

      // Aliases are generated here, never taken from the shop. The *filter* is
      // shop data and goes through the same escaping as the SKU search — a
      // connector must not assume its inputs are tame just because they came
      // back from the platform a moment ago.
      const query =
        'query HubMetafieldOwners {\n' +
        batch
          .map(
            (field, index) =>
              `  f${index}: products(first: 1, query: "${escapeSearchValue(
                `metafields.${field.namespace}.${field.key}:*`,
              )}") { nodes { metafields(first: 30) { nodes { namespace key ` +
              'reference { ... on Metaobject { type } } ' +
              'references(first: 1) { nodes { ... on Metaobject { type } } } } } } }',
          )
          .join('\n') +
        '\n}';

      const data = await client.request<
        Record<
          string,
          { nodes?: Array<{ metafields?: { nodes?: SampledMetafieldNode[] } } | null> }
        >
      >(ctx, query, {});

      for (const [index, field] of batch.entries()) {
        const wanted = `${field.namespace}.${field.key}`;
        for (const product of data[`f${index}`]?.nodes ?? []) {
          for (const held of product?.metafields?.nodes ?? []) {
            if (`${held?.namespace}.${held?.key}` !== wanted) continue;

            // `reference` is null on a list-typed field and `references` is
            // null on a single one, so both are asked for and either answers.
            const type = held?.reference?.type ?? held?.references?.nodes?.[0]?.type;
            if (type) found.set(wanted, type);
          }
        }
      }
    }

    // Then a sweep of recent products, for anything the filter did not match.
    //
    // Measured, not defensive: `metafields.shopify.color-pattern:*` returns
    // nothing on a shop where thirty products carry that field, while a plain
    // read of recent products finds it immediately. The filter is precise but
    // not exhaustive, and the sweep is exhaustive but lucky — so both run, and
    // one request covers every field the first pass missed.
    if (found.size < fields.length) {
      const data = await client.request<{
        products?: { nodes?: Array<{ metafields?: { nodes?: SampledMetafieldNode[] } } | null> };
      }>(ctx, METAFIELD_SAMPLE_QUERY, { first: METAFIELD_SAMPLE_SIZE });

      for (const product of data.products?.nodes ?? []) {
        for (const held of product?.metafields?.nodes ?? []) {
          if (!held?.namespace || !held.key) continue;

          const name = `${held.namespace}.${held.key}`;
          if (found.has(name)) continue;

          const type = held.reference?.type ?? held.references?.nodes?.[0]?.type;
          if (type) found.set(name, type);
        }
      }
    }

    return found;
  }

  /**
   * Replace category ids with the names a human would recognise, in place.
   *
   * A constraint gives `ae-2-2-3-2` and nothing else, which tells an operator
   * nothing; the taxonomy knows it as "Gaming Cards". Every distinct id across
   * every definition is resolved in one aliased request, and anything that does
   * not resolve keeps its id as its label — an unhelpful name is still better
   * than dropping a category the field genuinely requires.
   */
  async function labelCategories(
    ctx: Ctx,
    definitions: readonly ListingMetafieldDefinition[],
  ): Promise<void> {
    const ids = [
      ...new Set(definitions.flatMap((d) => (d.requiresCategory ?? []).map((c) => c.id))),
    ].slice(0, MAX_CATEGORY_LABELS);
    if (ids.length === 0) return;

    const labels = new Map<string, string>();

    for (let i = 0; i < ids.length; i += CATEGORY_LABEL_BATCH) {
      const batch = ids.slice(i, i + CATEGORY_LABEL_BATCH);

      // Aliases are generated here; the ids came from the shop a moment ago and
      // are still escaped, for the reason `escapeSearchValue` exists.
      const query =
        'query HubTaxonomyNames {\n' +
        batch
          .map(
            (id, index) =>
              `  c${index}: node(id: "${escapeSearchValue(id)}") { ... on TaxonomyCategory { id name } }`,
          )
          .join('\n') +
        '\n}';

      const data = await client.request<Record<string, { id?: string; name?: string } | null>>(
        ctx,
        query,
        {},
      );

      for (const index of batch.keys()) {
        const node = data[`c${index}`];
        if (node?.id && node.name) labels.set(node.id, node.name);
      }
    }

    for (const definition of definitions) {
      if (!definition.requiresCategory) continue;
      definition.requiresCategory = definition.requiresCategory.map((category) => ({
        id: category.id,
        label: labels.get(category.id) ?? category.label,
      }));
    }
  }

  /** Every entry of one metaobject type, or undefined when they cannot be read. */
  async function readVocabulary(
    ctx: Ctx,
    type: string,
    limit: number,
  ): Promise<ListingMetafieldChoice[] | undefined> {
    const data = await client.request<{
      metaobjects?: { nodes?: Array<{ id?: string; displayName?: string } | null> } | null;
    }>(ctx, METAOBJECT_ENTRIES_QUERY, { type, first: limit });

    // Null, not empty: the scope is missing. An empty list is a real answer and
    // must not be reported as a failure.
    if (!data.metaobjects) return undefined;

    const choices: ListingMetafieldChoice[] = [];
    for (const node of data.metaobjects.nodes ?? []) {
      if (node?.id) choices.push({ value: node.id, label: node.displayName ?? node.id });
    }
    return choices;
  }

  async function resolveProductId(ctx: Ctx, variantGid: string): Promise<string> {
    const data = await client.request<{ node: VariantNode | null }>(ctx, VARIANT_QUERY, {
      id: variantGid,
    });

    const id = data.node?.product?.id;
    if (!id) {
      throw new Error(`Shopify variant ${variantGid} has no product; it may be deleted.`);
    }
    return id;
  }
}

/**
 * The metafields for one owner, in Shopify's input shape, or undefined.
 *
 * Undefined rather than an empty array on purpose: sending `metafields: []`
 * is a statement about the field, and this is meant to be silence.
 *
 * Values are passed through exactly as the core supplied them — they came from
 * `listMetafields`, already serialised for their own type, and a connector that
 * re-encoded them here would be the second place that decides what a list looks
 * like.
 */
function metafieldsFor(
  req: CreateListingRequest,
  owner: 'product' | 'variant',
): Array<{ namespace: string; key: string; type: string; value: string }> | undefined {
  const fields = (req.metafields ?? [])
    .filter((field) => field.owner === owner)
    .map(({ namespace, key, type, value }) => ({ namespace, key, type, value }));

  return fields.length > 0 ? fields : undefined;
}

/**
 * Quote a value for Shopify's search syntax.
 *
 * **Backslashes first, then quotes, and the order is the whole point.** Doing
 * quotes alone leaves the escape character itself unescaped, so a value ending
 * in `\` escapes the closing quote this function just added and the rest of the
 * query becomes part of the string — the search then means something the caller
 * never asked for. CodeQL flagged exactly that (`js/incomplete-sanitization`)
 * on the first version of this, and was right to.
 *
 * Reachable even though a hub SKU code cannot contain either character:
 * `createListing` takes `sku` as an opaque string from the core, and a
 * connector must not assume its caller validated anything.
 */
function escapeSearchValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Where the hub's own code lives on a Shopify variant. */
export const HUB_CODE_NAMESPACE = 'inventory_hub';
export const HUB_CODE_KEY = 'code';

/**
 * The `id`-type definition that makes the hub code unique and exactly
 * lookup-able (`productVariantByIdentifier` requires type `id`). A store-level
 * write, made once, deliberately not by the connector on its own: it changes
 * the shop, so the operator or a reviewed script does it.
 */
export function hubCodeDefinitionInput(): Record<string, unknown> {
  return {
    name: 'Inventory hub code',
    namespace: HUB_CODE_NAMESPACE,
    key: HUB_CODE_KEY,
    description: 'The Multi-Channel Inventory Hub identifier for this variant.',
    type: 'id',
    ownerType: 'PRODUCTVARIANT',
  };
}

function hubCodeMetafield(code: string): {
  namespace: string;
  key: string;
  type: string;
  value: string;
} {
  return { namespace: HUB_CODE_NAMESPACE, key: HUB_CODE_KEY, type: 'id', value: code };
}

/** The customer a pickup draft goes under, from channel settings. */
function pickupCustomerOf(ctx: Ctx, prepaid: boolean): string {
  const key = prepaid ? 'pickupPaidCustomerId' : 'pickupUnpaidCustomerId';
  const value = String(ctx.config[key] ?? '').trim();
  if (!value) {
    throw new ShopifyError(
      `Set “Customer for ${prepaid ? 'prepaid' : 'pay-in-store'} pickup orders” in this ` +
        'channel’s settings first.',
    );
  }
  return value.startsWith('gid://') ? value : `gid://shopify/Customer/${value}`;
}

/**
 * A missing scope reads as a bare "access denied", which says nothing about what
 * to change.
 */
async function draftCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const message = (error as Error).message;
    if (/access denied|write_draft_orders|read_draft_orders/i.test(message)) {
      throw new ShopifyError(
        'Shopify refused the draft order: the app needs the write_draft_orders scope. Add it ' +
          'in the Dev Dashboard, release a new version, and install that version on the store. ' +
          `(${message})`,
      );
    }
    throw error;
  }
}

function orderGid(order: ShopifyOrder): string | undefined {
  return order.admin_graphql_api_id ?? (order.id ? `gid://shopify/Order/${order.id}` : undefined);
}

function noteAttributes(order: ShopifyOrder): Record<string, string> {
  return Object.fromEntries(
    (order.note_attributes ?? [])
      .filter((a) => typeof a.name === 'string' && typeof a.value === 'string')
      .map((a) => [a.name as string, a.value as string]),
  );
}

function draftState(ctx: Ctx, node: DraftOrderNode): DraftOrderState {
  const attributes = Object.fromEntries(
    (node.customAttributes ?? []).map((a) => [a.key, a.value ?? '']),
  );
  const number = node.id.match(/\/DraftOrder\/(\d+)$/)?.[1];
  const shop = String(ctx.config.shopDomain ?? '');
  return {
    draftOrderId: node.id,
    name: node.name ?? '',
    status: node.status === 'COMPLETED' ? 'completed' : 'open',
    ...(node.order?.id ? { orderId: node.order.id } : {}),
    ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    ...(number && shop ? { adminUrl: `https://${shop}/admin/draft_orders/${number}` } : {}),
  };
}

function requireListing(externalListingId: string | null): void {
  if (!externalListingId) {
    throw new Error('This allocation has no Shopify variant id yet.');
  }
}

/**
 * Stable idempotency key.
 *
 * Hashed rather than concatenated so the value stays a bounded length whatever
 * Shopify's ids look like, while remaining a pure function of them.
 */
function eventId(orderId: string, lineId: string | number, variantGid: string): string {
  return createHash('sha256')
    .update(`shopify:${orderId}:${lineId}:${variantGid}`)
    .digest('hex')
    .slice(0, 40);
}

/** Shopify quotes money as a decimal string. Parsed without touching a float. */
export function priceToCents(value: string): number | undefined {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const padded = fraction.padEnd(2, '0').slice(0, 2);
  return Number(whole) * 100 + Number(padded);
}

export function centsToPrice(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Wire types and documents
// ---------------------------------------------------------------------------

interface ShopifyOrder {
  id?: number | string;
  name?: string;
  admin_graphql_api_id?: string;
  created_at?: string;
  note_attributes?: Array<{ name?: unknown; value?: unknown }>;
  line_items?: Array<{
    id?: number | string;
    variant_id?: number | string | null;
    admin_graphql_api_variant_id?: string | null;
    quantity?: number;
  }>;
}

interface DraftOrderNode {
  id: string;
  name?: string;
  status?: string;
  order?: { id?: string } | null;
  customAttributes?: Array<{ key: string; value?: string | null }>;
}

const DRAFT_ORDER_FIELDS = /* GraphQL */ `
  id
  name
  status
  order {
    id
  }
  customAttributes {
    key
    value
  }
`;

const DRAFT_ORDER_CREATE = /* GraphQL */ `
  mutation CreatePickupDraft($input: DraftOrderInput!) {
    draftOrderCreate(input: $input) {
      draftOrder {
        ${DRAFT_ORDER_FIELDS}
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const DRAFT_ORDER_COMPLETE = /* GraphQL */ `
  mutation CompletePickupDraft($id: ID!) {
    draftOrderComplete(id: $id) {
      draftOrder {
        ${DRAFT_ORDER_FIELDS}
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const DRAFT_ORDER_DELETE = /* GraphQL */ `
  mutation DeletePickupDraft($input: DraftOrderDeleteInput!) {
    draftOrderDelete(input: $input) {
      deletedId
      userErrors {
        field
        message
      }
    }
  }
`;

const DRAFT_ORDERS_BY_TAG = /* GraphQL */ `
  query PickupDraftSearch($query: String!) {
    draftOrders(first: 100, sortKey: UPDATED_AT, reverse: true, query: $query) {
      nodes {
        ${DRAFT_ORDER_FIELDS}
      }
    }
  }
`;

const DRAFT_ORDERS_QUERY = /* GraphQL */ `
  query PickupDrafts($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on DraftOrder {
        ${DRAFT_ORDER_FIELDS}
      }
    }
  }
`;

interface VariantNode {
  id?: string;
  price?: string;
  product?: { id?: string };
  inventoryItem?: {
    id?: string;
    tracked?: boolean;
    inventoryLevels?: {
      nodes?: Array<{
        location?: { id?: string };
        quantities?: Array<{ name: string; quantity: number }>;
      }>;
    };
  };
}

/**
 * Everything a push needs about one variant, in a single round trip.
 *
 * The inventory levels are here because `inventorySetQuantities` requires the
 * current quantity as a compare-and-swap value. Fetching it separately would
 * leave a gap between the read and the write in which the number could move —
 * which is the race the compare is there to catch, so opening one to satisfy it
 * would be self-defeating.
 */
const VARIANT_QUERY = /* GraphQL */ `
  query VariantForSync($id: ID!) {
    node(id: $id) {
      ... on ProductVariant {
        id
        price
        product {
          id
        }
        inventoryItem {
          id
          tracked
          inventoryLevels(first: 20) {
            nodes {
              location {
                id
              }
              quantities(names: ["available"]) {
                name
                quantity
              }
            }
          }
        }
      }
    }
  }
`;

/** Only what a matcher can use. See `enumerateListings` on why quantity is absent. */
interface EnumeratedVariantNode {
  id?: string;
  title?: string;
  displayName?: string;
  sku?: string;
  hubCode?: { value?: string } | null;
  barcode?: string;
  price?: string;
  legacyResourceId?: string;
  product?: { title?: string; status?: string; legacyResourceId?: string; tags?: string[] };
}

const ENUMERATE_LISTINGS_QUERY = /* GraphQL */ `
  query EnumerateListings($first: Int!, $after: String, $query: String) {
    productVariants(first: $first, after: $after, query: $query) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        title
        displayName
        sku
        hubCode: metafield(namespace: "inventory_hub", key: "code") {
          value
        }
        barcode
        price
        legacyResourceId
        product {
          title
          status
          legacyResourceId
          tags
        }
      }
    }
  }
`;

/**
 * `productTags` is an edge/node string connection, not a `nodes` list — one of
 * the few connections in this schema that is, so the shape here deliberately
 * does not mirror the queries above it.
 */
const PRODUCT_TAGS_QUERY = /* GraphQL */ `
  query HubProductTags($first: Int!, $after: String) {
    productTags(first: $first, after: $after) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node
      }
    }
  }
`;

// \`Publication.name\` is deprecated in favour of the Catalog interface's
// \`title\`, but \`title\` is not queryable on \`Publication\` directly and \`name\`
// is present and valid in the pinned 2026-07 version. Kept until a version bump
// forces the Catalog-shaped read.
const PUBLICATIONS_QUERY = /* GraphQL */ `
  query HubPublications($first: Int!) {
    publications(first: $first) {
      nodes {
        id
        name
      }
    }
  }
`;

const PUBLISH_MUTATION = /* GraphQL */ `
  mutation HubPublish($id: ID!, $input: [PublicationInput!]!) {
    publishablePublish(id: $id, input: $input) {
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * How many "who uses this field" lookups to alias into one request.
 *
 * Each is a `products(first: 1)` with its metafields, so the calculated cost of
 * a batch this size stays well inside Shopify's bucket while a shop with twenty
 * reference fields still resolves in a single round trip.
 */
const OWNER_LOOKUP_BATCH = 20;

/** Recent products read in the second pass, for fields the filter does not match. */
const METAFIELD_SAMPLE_SIZE = 50;

/** Category names resolved per request, and in total across a `listMetafields`. */
const CATEGORY_LABEL_BATCH = 50;
const MAX_CATEGORY_LABELS = 200;

/**
 * A taxonomy constraint value as the id `productCreate` wants.
 *
 * `constraints.values` yields the bare handle (`ae-2-2-3-2`) while every other
 * surface — the field on a product, `ProductCreateInput.category` — speaks
 * GIDs. Normalised here so the core never has to know either spelling, and
 * tolerant of a value that already arrives as a GID.
 */
function toTaxonomyGid(value: string): string {
  return value.startsWith('gid://') ? value : `gid://shopify/TaxonomyCategory/${value}`;
}

interface MetafieldDefinitionNode {
  name?: string;
  namespace?: string;
  key?: string;
  type?: { name?: string };
  constraints?: {
    key?: string;
    values?: { nodes?: Array<{ value?: string } | null> };
  } | null;
}

interface SampledMetafieldNode {
  namespace?: string;
  key?: string;
  reference?: { type?: string } | null;
  references?: { nodes?: Array<{ type?: string } | null> } | null;
}

const METAFIELD_DEFINITIONS_QUERY = /* GraphQL */ `
  query HubMetafieldDefinitions($ownerType: MetafieldOwnerType!) {
    metafieldDefinitions(ownerType: $ownerType, first: 250) {
      nodes {
        name
        namespace
        key
        type {
          name
        }
        constraints {
          key
          values(first: 25) {
            nodes {
              value
            }
          }
        }
      }
    }
  }
`;

const METAFIELD_SAMPLE_QUERY = /* GraphQL */ `
  query HubMetafieldSample($first: Int!) {
    products(first: $first, sortKey: UPDATED_AT, reverse: true) {
      nodes {
        metafields(first: 30) {
          nodes {
            namespace
            key
            reference {
              ... on Metaobject {
                type
              }
            }
            references(first: 1) {
              nodes {
                ... on Metaobject {
                  type
                }
              }
            }
          }
        }
      }
    }
  }
`;

const METAOBJECT_ENTRIES_QUERY = /* GraphQL */ `
  query HubMetaobjectEntries($type: String!, $first: Int!) {
    metaobjects(type: $type, first: $first) {
      nodes {
        id
        displayName
      }
    }
  }
`;

const FIND_VARIANT_BY_HUB_CODE_QUERY = /* GraphQL */ `
  query FindVariantByHubCode($namespace: String!, $key: String!, $value: String!) {
    productVariantByIdentifier(
      identifier: { customId: { namespace: $namespace, key: $key, value: $value } }
    ) {
      id
    }
  }
`;

const FIND_VARIANT_BY_SKU_QUERY = /* GraphQL */ `
  query FindVariantBySku($query: String!) {
    productVariants(first: 5, query: $query) {
      nodes {
        id
        sku
      }
    }
  }
`;

const CREATE_PRODUCT_MUTATION = /* GraphQL */ `
  mutation CreateDraftProduct($product: ProductCreateInput!, $media: [CreateMediaInput!]) {
    productCreate(product: $product, media: $media) {
      product {
        id
        variants(first: 1) {
          nodes {
            id
          }
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const CREATE_VARIANT_MUTATION = /* GraphQL */ `
  mutation CreateProductVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkCreate(productId: $productId, variants: $variants) {
      productVariants {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const SET_SKU_MUTATION = /* GraphQL */ `
  mutation SetVariantSku($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      userErrors {
        field
        message
      }
    }
  }
`;

const LISTING_STATUS_QUERY = /* GraphQL */ `
  query HubListingStatus($id: ID!) {
    node(id: $id) {
      ... on ProductVariant {
        product {
          id
          status
          totalInventory
        }
      }
    }
  }
`;

const SET_STATUS_MUTATION = /* GraphQL */ `
  mutation HubSetStatus($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Everything `updateListingAttributes` compares against, in one read.
 *
 * Tags, category and custom fields together rather than three queries: the
 * whole call is one read and at most one write, so the batch costs two round
 * trips per listing at the connector's 2/s and not four.
 *
 * `metafields(first: 250)` is the whole set — a product carrying more than 250
 * would report a field as missing that is not, and this store's richest carries
 * six. There is no `HasMetafieldsIdentifier` argument to ask for named fields
 * only; that shape does not exist in `2026-07` and was tried first.
 */
const LISTING_ATTRIBUTES_QUERY = /* GraphQL */ `
  query HubListingAttributes($id: ID!) {
    node(id: $id) {
      ... on ProductVariant {
        product {
          id
          tags
          category {
            id
          }
          metafields(first: 250) {
            nodes {
              namespace
              key
              value
            }
          }
        }
      }
    }
  }
`;

const UPDATE_ATTRIBUTES_MUTATION = /* GraphQL */ `
  mutation HubUpdateListingAttributes($input: ProductUpdateInput!) {
    productUpdate(product: $input) {
      product {
        id
        tags
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const LISTING_URL_QUERY = /* GraphQL */ `
  query HubListingUrl($id: ID!) {
    node(id: $id) {
      ... on ProductVariant {
        displayName
        barcode
        sku
        product {
          id
          legacyResourceId
          onlineStoreUrl
        }
      }
    }
  }
`;

const PRODUCT_MEDIA_QUERY = /* GraphQL */ `
  query HubProductMedia($id: ID!) {
    product(id: $id) {
      media(first: 20) {
        nodes {
          id
        }
      }
    }
  }
`;

const ADD_MEDIA_MUTATION = /* GraphQL */ `
  mutation HubAddMedia($productId: ID!, $media: [CreateMediaInput!]!) {
    productUpdate(product: { id: $productId }, media: $media) {
      userErrors {
        field
        message
      }
    }
  }
`;

// \`productDeleteMedia\` is deprecated in 2026-07 in favour of \`fileUpdate\`,
// which needs the \`write_files\` scope this app does not carry. Still valid in
// the pinned version, and a media delete is a product write; revisit on a
// version bump.
const DELETE_MEDIA_MUTATION = /* GraphQL */ `
  mutation HubDeleteMedia($productId: ID!, $mediaIds: [ID!]!) {
    productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
      mediaUserErrors {
        field
        message
      }
    }
  }
`;

const LIVE_STATE_QUERY = /* GraphQL */ `
  query LiveListingState($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        price
        inventoryItem {
          id
          tracked
          inventoryLevels(first: 20) {
            nodes {
              location {
                id
              }
              quantities(names: ["available"]) {
                name
                quantity
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * `@idempotent` is mandatory on this mutation from 2026-07 — Shopify rejects the
 * call outright without it. The key is a fresh UUID per attempt; see the comment
 * at the call site for why that is the honest choice rather than a hash of the
 * operation.
 */
const SET_QUANTITY_MUTATION = /* GraphQL */ `
  mutation SetInventoryQuantity($input: InventorySetQuantitiesInput!, $key: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $key) {
      userErrors {
        field
        message
      }
    }
  }
`;

const SET_PRICE_MUTATION = /* GraphQL */ `
  mutation SetVariantPrice($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      userErrors {
        field
        message
      }
    }
  }
`;
