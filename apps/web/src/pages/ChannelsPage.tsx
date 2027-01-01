import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import {
  describeDriftKind,
  describeSyncMode,
  useChannels,
  useConnectors,
  useCreateChannel,
  useDeleteChannel,
  useExportChannel,
  useImportChannelFile,
  useDraftSoldOut,
  useReconcileChannel,
  useUpdateChannel,
  type Channel,
  type ConnectorSummary,
  type Drift,
  type ImportKind,
  type ImportSummary,
  type ReconcileOutcome,
} from '../api/channels';
import { SchemaForm, SecretFields } from '../components/SchemaForm';
import { ExportComparison } from '../components/ExportComparison';
import { SinglesListing } from '../components/SinglesListing';
import { ApiError } from '../api/client';
import {
  MAX_ITEMS,
  useBackfillAttributes,
  useRuleRun,
  useStartRuleRun,
  useChannelMetafields,
  useChannelPendingImages,
  useChannelPendingAttributes,
  useChannelPublications,
  useChannelTags,
  usePushListingImages,
} from '../api/listings';
import type { ListingMetafieldDefinition } from '../api/listings';
import { formatPrice, useSetLedgerQuantity } from '../api/inventory';
import { SKU_CONDITIONS } from '../constants';
import {
  useApplyProposal,
  useDismissProposal,
  useRarities,
  useRepriceProposals,
  useRepriceSweep,
  useSweepStatus,
} from '../api/pricing';
import { useLocalSets } from '../api/catalog';
import { suggestChoice, suggestTag } from '../tagSuggest';
import { RuleRunPanel } from '../components/RuleRunPanel';
import { RuleTable } from '../components/RuleTable';
import { SetTagDrafts } from '../components/SetTagDrafts';
import { externalLinks } from '../externalLinks';
import type { TagRule, VendorRule, MetafieldRule } from '../api/channels';

/** How a rule reads in a table, rather than as its wire value. */
const RULE_LABELS: Record<TagRule['match'], string> = {
  game: 'Game is',
  set: 'Set is',
  'name-contains': 'Name contains',
  kind: 'Item is a',
};

/**
 * The `kind` vocabulary, spelled for a person.
 *
 * `other` is the honest word for the `NA` condition — a playmat, a binder, a
 * Funko Pop — so the label says what it covers rather than making the operator
 * guess what "other" excludes.
 */
const KIND_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'single', label: 'single (a card with a condition)' },
  { value: 'sealed', label: 'sealed product' },
  { value: 'other', label: 'other (playmat, binder, accessory)' },
];

/**
 * A rule's value as a person reads it.
 *
 * Only `kind` differs from its stored form — a game or set value is the
 * catalogue's own spelling and must be shown verbatim, because that exactness
 * is what makes the rule predictable.
 */
function describeRuleValue(rule: { match: TagRule['match']; value: string }): string {
  if (rule.match !== 'kind') return rule.value;
  return KIND_OPTIONS.find((k) => k.value === rule.value)?.label ?? rule.value;
}

/**
 * One collapsible section of a channel card.
 *
 * A channel card grows without bound: a store with a dozen tag rules, a vendor
 * per game and several custom-field rules runs to multiple screens, which
 * pushes everything below it — repricing, reconciliation — out of reach behind
 * a scroll past rules nobody is currently reading.
 *
 * Folded by default for that reason, with one exception the caller makes.
 * `state` is what keeps a folded section honest: a summary that says how many
 * rules are set, or whether repricing is on, means folding hides the controls
 * without hiding the answer.
 */
function ChannelSection({
  title,
  state,
  id,
  defaultOpen,
  children,
}: {
  title: string;
  state?: ReactNode;
  id?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="file-transport panel-details" open={defaultOpen} {...(id ? { id } : {})}>
      <summary>
        <h3>{title}</h3>
        {state}
      </summary>
      {children}
    </details>
  );
}

/**
 * Channel configuration (§7).
 *
 * Admin-only on the server; this page simply reflects that. Every settings form
 * here is generated from the connector's own JSON Schema — nothing about
 * Shopify is hard-coded, which is what lets a community connector arrive with a
 * working settings UI.
 */
export function ChannelsPage() {
  const channels = useChannels();
  const connectors = useConnectors();
  const [adding, setAdding] = useState(false);

  // Alert and log rows on the Activity page link here — as /channels#<id> for
  // a whole card, or #repricing-<id> for a panel inside one. The cards render
  // only after the channels query resolves, so the browser's own load-time
  // hash scroll finds nothing; scroll once the target exists.
  useEffect(() => {
    if (!channels.data) return;
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const target = document.getElementById(hash);
    if (!target) return;
    // A target inside a collapsed disclosure has no layout, so scrolling to it
    // silently does nothing. Open every one above it first — otherwise a deep
    // link works or not depending on whether the reader happened to fold the
    // card earlier, which is the worst kind of intermittent. The target may be
    // a disclosure itself (the repricing section is), and landing on a folded
    // section is only marginally better than landing nowhere.
    if (target instanceof HTMLDetailsElement) target.open = true;
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
    target.scrollIntoView({ block: 'start' });
  }, [channels.data]);

  if (channels.isError) {
    const message = (channels.error as Error).message;
    return (
      <section>
        <h1>Channels</h1>
        <p className="error">{message}</p>
        {/role|forbidden|admin/i.test(message) && (
          <p className="muted">
            Connecting a channel stores credentials that can change prices and stock on a live
            storefront, so it is restricted to administrators.
          </p>
        )}
      </section>
    );
  }

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Channels</h1>
          <p className="muted">Where stock is listed for sale.</p>
        </div>
        {!adding && connectors.data && connectors.data.length > 0 && (
          <button type="button" onClick={() => setAdding(true)}>
            Connect a channel
          </button>
        )}
      </header>

      {adding && connectors.data && (
        <AddChannel connectors={connectors.data} onDone={() => setAdding(false)} />
      )}

      {channels.isLoading && <p className="muted">Loading…</p>}

      {channels.data?.length === 0 && !adding && (
        <div className="panel">
          <p className="muted">
            No channels connected yet. Stock will sit unallocated until one exists.
          </p>
        </div>
      )}

      {channels.data?.map((channel) => (
        <ChannelCard key={channel.id} channel={channel} />
      ))}
    </section>
  );
}

function AddChannel({
  connectors,
  onDone,
}: {
  connectors: ConnectorSummary[];
  onDone: () => void;
}) {
  const create = useCreateChannel();
  const [connectorKey, setConnectorKey] = useState(connectors[0]?.key ?? '');
  const [displayName, setDisplayName] = useState('');
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [secrets, setSecrets] = useState<Record<string, string>>({});

  const connector = connectors.find((c) => c.key === connectorKey);

  return (
    <div className="panel">
      <h2>Connect a channel</h2>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(
            {
              connectorKey,
              displayName: displayName.trim(),
              config,
              ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
            },
            { onSuccess: onDone },
          );
        }}
      >
        <label htmlFor="connector">Connector</label>
        <select
          id="connector"
          value={connectorKey}
          onChange={(e) => {
            setConnectorKey(e.target.value);
            // Settings belong to a connector; carrying them across would submit
            // fields the new one never declared.
            setConfig({});
            setSecrets({});
          }}
        >
          {connectors.map((c) => (
            <option key={c.key} value={c.key}>
              {c.displayName}
            </option>
          ))}
        </select>

        {connector && (
          <>
            <p className="field-hint">
              {connector.description} · {describeSyncMode(connector.syncMode)}
            </p>

            <label htmlFor="displayName">Name</label>
            <input
              id="displayName"
              required
              placeholder="e.g. My Shopify Store"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />

            <SchemaForm
              schema={connector.configSchema}
              value={config}
              onChange={setConfig}
              idPrefix="new"
            />

            <SecretFields
              fields={connector.secretFields}
              alreadySet={[]}
              optional={connector.optionalSecretFields}
              value={secrets}
              onChange={setSecrets}
              idPrefix="new"
            />
          </>
        )}

        <div className="inline-form">
          <button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Connecting…' : 'Connect'}
          </button>
          <button type="button" className="ghost" onClick={onDone}>
            Cancel
          </button>
        </div>

        {create.isError && <FormError error={create.error as Error} />}
      </form>
    </div>
  );
}

function ChannelCard({ channel }: { channel: Channel }) {
  const connectors = useConnectors();
  const update = useUpdateChannel();
  const remove = useDeleteChannel();

  const [editing, setEditing] = useState(false);
  const [config, setConfig] = useState<Record<string, unknown>>(channel.config);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const connector = connectors.data?.find((c) => c.key === channel.connectorKey);
  const missingSecrets = channel.secretFieldsRequired.filter(
    (field) => !channel.secretsSet.includes(field),
  );

  return (
    <div className="panel" id={channel.id}>
      {/* Open by default: a channel card is a working surface, not a
          set-and-forget section — collapsing is for scanning past the ones
          not being worked on. */}
      <details className="panel-details" open>
        <summary>
          <div className="channel-head">
            <div>
              <h2>{channel.displayName}</h2>
              <p className="muted">
                <code>{channel.connectorKey}</code> · {describeSyncMode(channel.syncMode)} ·{' '}
                {channel.allocationCount} allocation{channel.allocationCount === 1 ? '' : 's'}
              </p>
            </div>
            <span className={`chip ${channel.enabled ? 'chip-pooled' : ''}`}>
              {channel.enabled ? 'enabled' : 'disabled'}
            </span>
          </div>
        </summary>

        {channel.healthStatus === 'error' && channel.healthDetail && (
          <p className="error">{channel.healthDetail}</p>
        )}

        {/* Until credentials exist the channel cannot authenticate, so say so
          plainly rather than letting pushes fail mysteriously later. */}
        {missingSecrets.length > 0 && (
          <p className="error">Not connected yet — still needs: {missingSecrets.join(', ')}.</p>
        )}

        {channel.webhookPath && (
          <p className="field-hint">
            Webhook endpoint:{' '}
            <code>
              {window.location.origin}
              {channel.webhookPath}
            </code>
            <br />
            Point the platform&apos;s order-created webhook here. Deliveries are rejected unless
            signed with the secret above.
          </p>
        )}

        {/* An allocation cannot push until it holds the channel's own listing id,
          and for Shopify that id belongs to a variant the operator already
          created. This is where those get joined up. */}
        {channel.capabilities.includes('listing.enumerate') && (
          <p className="field-hint">
            <Link to="/match">Match listings →</Link> Link products already on this channel to
            inventory, one set at a time. <Link to="/unlinked">See what is not linked →</Link>
          </p>
        )}

        {/* The other direction: stock the ledger holds and the channel does not.
          Drafts only, for items picked by hand. */}
        {channel.capabilities.includes('listing.create') && (
          <p className="field-hint">
            <Link to="/list">List on this channel →</Link> Create draft listings for selected items
            the channel does not carry yet.
          </p>
        )}

        <ListingDefaults channel={channel} />

        {channel.capabilities.includes('listing.create') &&
          channel.capabilities.includes('listing.enumerate') && (
            <SinglesListing channelId={channel.id} />
          )}

        {/* Directly under the rules it applies: the operator edits a rule and
            the way to reach what already exists is the next thing they see. */}
        <ListingRuleBackfill channel={channel} />

        <ListingImages channel={channel} />

        <Repricing channel={channel} />

        <Reconciliation channel={channel} />

        <FileTransport channel={channel} />
        <ListingComparison channel={channel} />

        {editing && connector ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              update.mutate(
                {
                  id: channel.id,
                  config,
                  ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
                },
                {
                  onSuccess: () => {
                    setSecrets({});
                    setEditing(false);
                  },
                },
              );
            }}
          >
            <SchemaForm
              schema={connector.configSchema}
              value={config}
              onChange={setConfig}
              idPrefix={channel.id}
            />
            <SecretFields
              fields={connector.secretFields}
              alreadySet={channel.secretsSet}
              optional={connector.optionalSecretFields}
              value={secrets}
              onChange={setSecrets}
              idPrefix={channel.id}
            />

            <div className="inline-form">
              <button type="submit" disabled={update.isPending}>
                Save
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setConfig(channel.config);
                  setSecrets({});
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            </div>

            {update.isError && <FormError error={update.error as Error} />}
          </form>
        ) : (
          <div className="inline-form">
            <button type="button" onClick={() => setEditing(true)}>
              Settings
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => update.mutate({ id: channel.id, enabled: !channel.enabled })}
              disabled={update.isPending}
            >
              {channel.enabled ? 'Disable' : 'Enable'}
            </button>

            {confirmDelete ? (
              <>
                <span className="muted">Delete permanently?</span>
                <button type="button" onClick={() => remove.mutate(channel.id)}>
                  Yes, delete
                </button>
                <button type="button" className="ghost" onClick={() => setConfirmDelete(false)}>
                  No
                </button>
              </>
            ) : (
              <button type="button" className="ghost" onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            )}
          </div>
        )}

        {remove.isError && <FormError error={remove.error as Error} />}
      </details>
    </div>
  );
}

/**
 * What a listing created on this channel should carry, and whether to create
 * one for new stock automatically.
 *
 * Here rather than on a settings page because it belongs to the channel: the
 * values are that channel's own vocabulary and mean nothing anywhere else.
 *
 * The tags are picked from what the store already uses, never typed from
 * memory and never derived — a tag the store does not use puts the product in
 * no collection, which is invisible in the shop and reported by nothing. The
 * server refuses the automatic toggle until something has been declared, so
 * the two controls are deliberately next to each other.
 */
function ListingDefaults({ channel }: { channel: Channel }) {
  const update = useUpdateChannel();
  const vocabulary = useChannelTags(channel.id, channel.capabilities.includes('listing.tags'));
  const metaVocab = useChannelMetafields(
    channel.id,
    channel.capabilities.includes('listing.metafields'),
  );
  const pubVocab = useChannelPublications(
    channel.id,
    channel.capabilities.includes('listing.publications'),
  );
  /**
   * What is actually in the ledger, which is what needs mapping. Offering every
   * set tcgcsv publishes would be hundreds of rows for a shop that stocks
   * twenty.
   */
  const heldSets = useLocalSets().data ?? [];

  const stored = channel.listingDefaults;
  const [rules, setRules] = useState<TagRule[]>(stored.tagRules ?? []);
  const [vendor, setVendor] = useState(stored.vendor ?? '');
  const [vendorRules, setVendorRules] = useState<VendorRule[]>(stored.vendorRules ?? []);
  const [metafieldRules, setMetafieldRules] = useState<MetafieldRule[]>(
    stored.metafieldRules ?? [],
  );
  const [category, setCategory] = useState(stored.category ?? '');
  const [publications, setPublications] = useState<string[]>(stored.publications ?? []);
  const [match, setMatch] = useState<TagRule['match']>('game');
  const [value, setValue] = useState('');
  const [tag, setTag] = useState('');

  // The custom-field rule builder's own inputs: which field, which card, which
  // value. Separate from the tag builder above so the two forms do not fight
  // over one set of state.
  const [mfDefKey, setMfDefKey] = useState('');
  const [mfMatch, setMfMatch] = useState<TagRule['match']>('game');
  const [mfValue, setMfValue] = useState('');
  const [mfChoice, setMfChoice] = useState('');

  if (!channel.capabilities.includes('listing.create')) return null;

  const declared =
    stored.tags !== undefined ||
    stored.tagRules !== undefined ||
    stored.vendor !== undefined ||
    stored.vendorRules !== undefined ||
    stored.category !== undefined ||
    stored.metafields !== undefined ||
    stored.metafieldRules !== undefined ||
    stored.publications !== undefined;

  const storeTags = vocabulary.data ?? [];
  const games = [...new Set(heldSets.flatMap((s) => (s.game ? [s.game] : [])))].sort();
  const sets = [...new Set(heldSets.map((s) => s.setName))].sort();

  const has = (m: TagRule['match'], v: string) => rules.some((r) => r.match === m && r.value === v);

  /**
   * Functional update, not `setRules([...rules, rule])`.
   *
   * Adding two suggestions before React re-renders — two quick clicks — makes
   * both calls read the same stale `rules`, so the second silently replaces the
   * first. Reproduced by clicking two chips in one tick: only one rule
   * survived, with no error.
   */
  const addRule = (rule: TagRule) => {
    setRules((current) =>
      current.some((r) => r.match === rule.match && r.value === rule.value && r.tag === rule.tag)
        ? current
        : [...current, rule],
    );
  };

  /**
   * Sets and games in the ledger with no rule yet, where exactly one of the
   * store's own tags plainly means the same thing.
   *
   * Nothing is invented: the proposal is always a tag the store already has,
   * and it only appears when there is exactly one candidate. A set the store
   * spells two ways produces no suggestion, which is the point.
   */
  const suggestions: TagRule[] = [
    // A `kind` value is this code's vocabulary, not the catalogue's, so it is
    // matched by the words a store actually uses — `single` does not normalise
    // to the tag `Singles`. Still only ever resolved against the store's own
    // tag list, so nothing is invented and a store without one is offered
    // nothing. Listed first because they are the broadest rules on the page.
    { match: 'kind' as const, value: 'single', candidates: ['Singles', 'Single'] },
    { match: 'kind' as const, value: 'sealed', candidates: ['Sealed', 'Sealed Product'] },
    ...games.map((g) => ({ match: 'game' as const, value: g, candidates: [g] })),
    ...sets.map((s) => ({ match: 'set' as const, value: s, candidates: [s] })),
  ]
    .filter((s) => !has(s.match, s.value))
    .flatMap(({ candidates, ...rule }) => {
      const tag = candidates.map((c) => suggestTag(c, storeTags)).find((t) => t != null);
      return tag == null ? [] : [{ ...rule, tag }];
    })
    .slice(0, 12);

  const metaDefs: ListingMetafieldDefinition[] = metaVocab.data ?? [];
  // Only fields with a fixed vocabulary can be rule-driven: a value is picked
  // from a list, never typed, the same discipline as tags.
  const referenceDefs = metaDefs.filter((d) => (d.choices?.length ?? 0) > 0);
  const selectedDef = referenceDefs.find((d) => `${d.namespace}.${d.key}` === mfDefKey);
  const pubs = pubVocab.data ?? [];

  const vendorForGame = (g: string) =>
    vendorRules.find((r) => r.match === 'game' && r.value === g)?.vendor ?? '';
  const setVendorForGame = (g: string, v: string) =>
    setVendorRules((current) => {
      const rest = current.filter((r) => !(r.match === 'game' && r.value === g));
      return v.trim() ? [...rest, { match: 'game' as const, value: g, vendor: v.trim() }] : rest;
    });

  /** A metafield rule's stored value, shown as the operator picked it. */
  const labelForMetafield = (rule: MetafieldRule): string => {
    const def = metaDefs.find(
      (d) =>
        d.owner === rule.metafield.owner &&
        d.namespace === rule.metafield.namespace &&
        d.key === rule.metafield.key,
    );
    const name = def?.name ?? `${rule.metafield.namespace}.${rule.metafield.key}`;
    const choice = def?.choices?.find((c) => c.value === rule.metafield.value)?.label;
    return `${name} = ${choice ?? rule.metafield.value}`;
  };

  /**
   * Functional update for the reason `addRule` documents: two chips clicked
   * before React re-renders would otherwise both read the same stale list and
   * the second would silently replace the first.
   */
  const putMetafieldRule = (rule: MetafieldRule) =>
    setMetafieldRules((current) => {
      // One value per (field, card): re-adding the same field for the same card
      // replaces rather than duplicating.
      const rest = current.filter(
        (r) =>
          !(
            r.match === rule.match &&
            r.value === rule.value &&
            r.metafield.namespace === rule.metafield.namespace &&
            r.metafield.key === rule.metafield.key
          ),
      );
      return [...rest, rule];
    });

  const addMetafieldRule = () => {
    if (!selectedDef || mfValue.trim() === '' || mfChoice === '') return;
    putMetafieldRule({
      match: mfMatch,
      value: mfValue.trim(),
      metafield: {
        owner: selectedDef.owner,
        namespace: selectedDef.namespace,
        key: selectedDef.key,
        type: selectedDef.type,
        value: mfChoice,
      },
    });
    setMfValue('');
    setMfChoice('');
  };

  /**
   * Games and sets in the ledger where exactly one entry of one of the store's
   * custom fields plainly means the same thing.
   *
   * The tag suggestions' argument, transplanted: nothing is invented — every
   * proposal is an entry the store already defined, and it only appears when
   * there is exactly one candidate. It is worth more here than for tags,
   * because a metaobject value is an opaque id, so matching by hand means
   * reading a dropdown of dozens of set names for each one.
   *
   * Every field is offered against every value, and that is not the shotgun it
   * looks like: `custom.game`'s entries are game names and `custom.set`'s are
   * set names, so label matching leaves only the pairings that could be right.
   */
  const metafieldSuggestions: Array<MetafieldRule & { label: string }> = referenceDefs
    .flatMap((def) =>
      [
        ...games.map((g) => ({ match: 'game' as const, value: g })),
        ...sets.map((s) => ({ match: 'set' as const, value: s })),
      ].flatMap((candidate) => {
        if (
          metafieldRules.some(
            (r) =>
              r.match === candidate.match &&
              r.value === candidate.value &&
              r.metafield.namespace === def.namespace &&
              r.metafield.key === def.key,
          )
        ) {
          return [];
        }
        const choice = suggestChoice(candidate.value, def.choices ?? []);
        if (!choice) return [];
        return [
          {
            ...candidate,
            metafield: {
              owner: def.owner,
              namespace: def.namespace,
              key: def.key,
              type: def.type,
              value: choice.value,
            },
            label: `${def.name} = ${choice.label}`,
          },
        ];
      }),
    )
    .slice(0, 12);

  const togglePublication = (id: string) =>
    setPublications((current) =>
      current.includes(id) ? current.filter((p) => p !== id) : [...current, id],
    );

  // Category choices come from what the chosen custom fields require — the same
  // constraint the /list screen surfaces. Deduped by id.
  const categoryOptions = [
    ...new Map(metaDefs.flatMap((d) => d.requiresCategory ?? []).map((c) => [c.id, c])).values(),
  ];

  const save = () =>
    update.mutate({
      id: channel.id,
      listingDefaults: {
        tagRules: rules,
        // Preserved: an empty list is a real answer and the only way to say
        // "nothing on every product", which is the usual case here.
        ...(stored.tags !== undefined ? { tags: stored.tags } : {}),
        ...(vendor.trim() ? { vendor: vendor.trim() } : {}),
        ...(vendorRules.length > 0 ? { vendorRules } : {}),
        ...(metafieldRules.length > 0 ? { metafieldRules } : {}),
        ...(category.trim() ? { category: category.trim() } : {}),
        ...(publications.length > 0 ? { publications } : {}),
        // Carried through untouched: this form does not edit the unconditional
        // metafields, and dropping them would silently discard fields set
        // elsewhere.
        ...(stored.metafields !== undefined ? { metafields: stored.metafields } : {}),
      },
    });

  // What a folded section still tells you. Rules are the thing that grows, so
  // the count is what a reader wants before deciding to open it.
  const ruleCount = rules.length + vendorRules.length + metafieldRules.length;

  return (
    <ChannelSection
      title="New listings"
      state={
        <span className="summary-state summary-state-quiet">
          {ruleCount > 0 ? `${ruleCount} rule${ruleCount === 1 ? '' : 's'}` : 'no rules yet'}
          {channel.autoListNewStock && ' · auto-list on'}
        </span>
      }
    >
      <p className="muted">
        Which tags a created product gets. Every tag here is one <em>you</em> picked from the
        store&rsquo;s own vocabulary — the rule just says which cards it applies to, so a mixed
        batch comes out correctly tagged.
      </p>

      <RuleTable
        rows={rules}
        textOf={(rule) => `${RULE_LABELS[rule.match]} ${describeRuleValue(rule)} ${rule.tag}`}
        keyOf={(rule) => `${rule.match}:${rule.value}:${rule.tag}`}
        cells={(rule) => (
          <>
            <td className="muted">{RULE_LABELS[rule.match]}</td>
            <td>{describeRuleValue(rule)}</td>
            <td className="muted">→</td>
            <td>
              <span className="chip">{rule.tag}</span>
            </td>
          </>
        )}
        onRemove={(rule) => setRules((current) => current.filter((r) => r !== rule))}
      />

      {suggestions.length > 0 && (
        <>
          <p className="field-hint">
            Suggested from what you hold, matched against the store&rsquo;s own tags. Nothing is
            applied until you add it.
          </p>
          <span className="chips">
            {suggestions.map((s) => (
              <button
                key={`${s.match}:${s.value}`}
                type="button"
                className="chip"
                title={`Add rule: ${RULE_LABELS[s.match]} ${s.value} → ${s.tag}`}
                onClick={() => addRule(s)}
              >
                + {s.value} → {s.tag}
              </button>
            ))}
          </span>
        </>
      )}

      <div className="inline-form">
        <select
          value={match}
          onChange={(event) => {
            setMatch(event.target.value as TagRule['match']);
            // The vocabularies do not overlap: a game name left in the box
            // would be an invalid `kind`, and would be dropped on read rather
            // than refused here — a rule that looks saved and never fires.
            setValue('');
          }}
          aria-label="What the rule looks at"
        >
          <option value="game">Game is</option>
          <option value="set">Set is</option>
          <option value="name-contains">Name contains</option>
          <option value="kind">Item is a</option>
        </select>

        {/*
          A `kind` value is a closed vocabulary this code owns, unlike a game or
          set name which comes from the catalogue. So it is a select, not a
          suggested free-text box: a typo would be dropped on read and the rule
          would silently never fire.
        */}
        {match === 'kind' ? (
          <select
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-label="Value to match"
          >
            <option value="">Pick…</option>
            {KIND_OPTIONS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input
              list={`rule-values-${channel.id}-${match}`}
              value={value}
              placeholder={match === 'name-contains' ? 'e.g. Elite Trainer Box' : 'Pick…'}
              onChange={(event) => setValue(event.target.value)}
              aria-label="Value to match"
            />
            <datalist id={`rule-values-${channel.id}-${match}`}>
              {(match === 'game' ? games : match === 'set' ? sets : []).map((v) => (
                <option key={v} value={v} />
              ))}
            </datalist>
          </>
        )}

        <span className="muted">→</span>

        <input
          list={`tags-${channel.id}`}
          value={tag}
          placeholder={storeTags.length > 0 ? 'Pick a tag…' : 'Type a tag…'}
          onChange={(event) => setTag(event.target.value)}
          aria-label="Tag to apply"
        />
        <datalist id={`tags-${channel.id}`}>
          {storeTags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>

        {/* An explicit button, not just Enter. With a datalist open the browser
            spends Enter on accepting the highlighted suggestion, so picking a
            tag from the list and pressing Enter adds nothing and looks broken —
            which is exactly what happened the first time this was driven. */}
        <button
          type="button"
          className="ghost"
          disabled={value.trim() === '' || tag.trim() === ''}
          onClick={() => {
            addRule({ match, value: value.trim(), tag: tag.trim() });
            setValue('');
            setTag('');
          }}
        >
          Add rule
        </button>
      </div>

      {channel.capabilities.includes('listing.tags') && (
        <SetTagDrafts
          channelId={channel.id}
          rules={rules}
          onAdd={(drafted) => drafted.forEach(addRule)}
        />
      )}

      <h4>Vendor</h4>
      <p className="field-hint">
        The publisher a created product carries. Set one per game where they differ; anything with
        no rule uses the default.
      </p>
      {games.length > 0 && (
        <table className="compact fit">
          <tbody>
            {games.map((g) => (
              <tr key={g}>
                <td className="muted">{g}</td>
                <td>
                  <input
                    value={vendorForGame(g)}
                    placeholder="e.g. The Pokémon Company"
                    aria-label={`Vendor for ${g}`}
                    onChange={(event) => setVendorForGame(g, event.target.value)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="inline-form">
        <label htmlFor={`vendor-${channel.id}`}>Default vendor</label>
        <input
          id={`vendor-${channel.id}`}
          value={vendor}
          placeholder="optional"
          onChange={(event) => setVendor(event.target.value)}
        />
        <span className="muted">Used for a card no vendor rule matches.</span>
      </div>

      {channel.capabilities.includes('listing.metafields') && (
        <>
          <h4>Custom fields</h4>
          <p className="field-hint">
            Metaobject fields like <code>custom.game</code> and <code>custom.set</code>, set from a
            rule so a mixed batch gets the right value. Each value is one <em>you</em> pick from the
            store&rsquo;s own vocabulary.
          </p>

          <RuleTable
            rows={metafieldRules}
            textOf={(rule) =>
              `${RULE_LABELS[rule.match]} ${describeRuleValue(rule)} ${labelForMetafield(rule)}`
            }
            keyOf={(rule) =>
              `${rule.match}:${rule.value}:${rule.metafield.key}:${rule.metafield.value}`
            }
            cells={(rule) => (
              <>
                <td className="muted">{RULE_LABELS[rule.match]}</td>
                <td>{describeRuleValue(rule)}</td>
                <td className="muted">→</td>
                <td>{labelForMetafield(rule)}</td>
              </>
            )}
            onRemove={(rule) => setMetafieldRules((current) => current.filter((r) => r !== rule))}
          />

          {metafieldSuggestions.length > 0 && (
            <>
              <p className="field-hint">
                Suggested from what you hold, matched against the store&rsquo;s own entries for each
                field. Nothing is applied until you add it.
              </p>
              <span className="chips">
                {metafieldSuggestions.map((s) => (
                  <button
                    key={`${s.match}:${s.value}:${s.metafield.namespace}.${s.metafield.key}`}
                    type="button"
                    className="chip"
                    title={`Add rule: ${RULE_LABELS[s.match]} ${s.value} → ${s.label}`}
                    // Rebuilt rather than spread: `label` is for this chip only
                    // and must not reach what gets saved.
                    onClick={() =>
                      putMetafieldRule({ match: s.match, value: s.value, metafield: s.metafield })
                    }
                  >
                    + {s.value} → {s.label}
                  </button>
                ))}
              </span>
            </>
          )}

          {metaVocab.isError ? (
            <p className="field-hint">
              The store&rsquo;s custom fields could not be read, so there is nothing to pick here.
            </p>
          ) : referenceDefs.length === 0 ? (
            <p className="field-hint">This store has no custom fields with a fixed vocabulary.</p>
          ) : (
            <div className="inline-form">
              <select
                value={mfDefKey}
                onChange={(event) => {
                  setMfDefKey(event.target.value);
                  setMfChoice('');
                }}
                aria-label="Custom field"
              >
                <option value="">Field…</option>
                {referenceDefs.map((d) => (
                  <option key={`${d.namespace}.${d.key}`} value={`${d.namespace}.${d.key}`}>
                    {d.name}
                  </option>
                ))}
              </select>

              <select
                value={mfMatch}
                onChange={(event) => {
                  setMfMatch(event.target.value as TagRule['match']);
                  setMfValue('');
                }}
                aria-label="What the rule looks at"
              >
                <option value="game">Game is</option>
                <option value="set">Set is</option>
                <option value="name-contains">Name contains</option>
                <option value="kind">Item is a</option>
              </select>

              {mfMatch === 'kind' ? (
                <select
                  value={mfValue}
                  onChange={(event) => setMfValue(event.target.value)}
                  aria-label="Value to match"
                >
                  <option value="">Pick…</option>
                  {KIND_OPTIONS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              ) : (
                <>
                  <input
                    list={`mf-values-${channel.id}-${mfMatch}`}
                    value={mfValue}
                    placeholder={mfMatch === 'name-contains' ? 'e.g. Elite Trainer Box' : 'Pick…'}
                    onChange={(event) => setMfValue(event.target.value)}
                    aria-label="Value to match"
                  />
                  <datalist id={`mf-values-${channel.id}-${mfMatch}`}>
                    {(mfMatch === 'game' ? games : mfMatch === 'set' ? sets : []).map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </>
              )}

              <span className="muted">→</span>

              <select
                value={mfChoice}
                onChange={(event) => setMfChoice(event.target.value)}
                aria-label="Value to set"
                disabled={!selectedDef}
              >
                <option value="">{selectedDef ? 'Value…' : 'Pick a field first'}</option>
                {(selectedDef?.choices ?? []).map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="ghost"
                disabled={!selectedDef || mfValue.trim() === '' || mfChoice === ''}
                onClick={addMetafieldRule}
              >
                Add field rule
              </button>
            </div>
          )}

          <h4>Category</h4>
          <div className="inline-form">
            <label htmlFor={`category-${channel.id}`}>Product category</label>
            {categoryOptions.length > 0 ? (
              <select
                id={`category-${channel.id}`}
                value={category}
                onChange={(event) => setCategory(event.target.value)}
              >
                <option value="">None</option>
                {categoryOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`category-${channel.id}`}
                value={category}
                placeholder="optional"
                onChange={(event) => setCategory(event.target.value)}
              />
            )}
            <span className="muted">
              Most custom fields are restricted to a category — without it they are rejected.
            </span>
          </div>
        </>
      )}

      {channel.capabilities.includes('listing.publications') && (
        <>
          <h4>Sales channels</h4>
          <p className="field-hint">
            Every created product is published to these. A draft stays invisible until you make it
            active — this only decides where it appears then.
          </p>
          {pubVocab.isError ? (
            <p className="field-hint">
              The store&rsquo;s sales channels could not be read. The app may need the{' '}
              <code>read_publications</code> scope.
            </p>
          ) : (
            <div className="checkbox-group">
              {pubs.map((p) => (
                <label key={p.id} className="inline-check">
                  <input
                    type="checkbox"
                    checked={publications.includes(p.id)}
                    onChange={() => togglePublication(p.id)}
                  />
                  {p.name}
                </label>
              ))}
            </div>
          )}
        </>
      )}

      <div className="inline-form">
        <button type="button" onClick={save} disabled={update.isPending}>
          Save
        </button>
      </div>

      <label className="inline-check">
        <input
          type="checkbox"
          checked={channel.autoListNewStock}
          disabled={update.isPending || !declared}
          onChange={(event) =>
            update.mutate({ id: channel.id, autoListNewStock: event.target.checked })
          }
        />
        List new stock here as it is taken in
      </label>

      {channel.capabilities.includes('listing.status') && (
        <>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={channel.draftAtSellout}
              disabled={update.isPending}
              onChange={(event) =>
                update.mutate({ id: channel.id, draftAtSellout: event.target.checked })
              }
            />
            Draft sold-out listings
          </label>

          {/* Shown only once the policy is on: a scope for something switched
              off is a question about nothing. */}
          {channel.draftAtSellout && (
            <div className="inline-form">
              <label htmlFor={`sellout-scope-${channel.id}`}>Applies to</label>
              <select
                id={`sellout-scope-${channel.id}`}
                value={channel.selloutScope}
                disabled={update.isPending}
                onChange={(event) =>
                  update.mutate({ id: channel.id, selloutScope: event.target.value })
                }
              >
                <option value="singles">Singles only</option>
                <option value="all">Everything — singles, sealed and the rest</option>
              </select>
            </div>
          )}

          <p className="field-hint">
            When a listing&rsquo;s quantity is pushed to zero, its product is unpublished — only if
            the store shows the <em>whole</em> product out of stock, so a sibling condition with
            copies keeps it live. Restocking never re-activates automatically; you publish it
            yourself, as with any draft. A nightly sweep catches anything that reached zero without
            a push.
          </p>
          <p className="field-hint">
            Singles only is the default because sealed product is restocked far more often than a
            given card is, so hiding a booster box that will be back next week is churn for nothing.
          </p>

          {/* Nested under the policy it reverses: publishing again is only ever
              a question about something this setting unpublished. */}
          {channel.draftAtSellout && (
            <>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={channel.reactivateOnRestock}
                  disabled={update.isPending}
                  onChange={(event) =>
                    update.mutate({ id: channel.id, reactivateOnRestock: event.target.checked })
                  }
                />
                Publish again when stock comes back
              </label>
              <p className="field-hint">
                Only a listing the hub unpublished itself — it records which ones those were.
                Anything you drafted by hand stays drafted, and so does anything unpublished before
                this setting existed. Off by default: leaving a sold-out page up costs nothing,
                while publishing something you held back on purpose is a decision you never made.
              </p>
            </>
          )}

          <DraftSoldOutNow channel={channel} />
        </>
      )}

      <p className="field-hint">
        {declared
          ? 'Adding stock creates a draft product tagged by whichever rules match it. Nothing ' +
            'becomes buyable until you publish it.'
          : 'Add at least one rule first. Without one the hub would have to guess a tag, and a ' +
            'guessed tag means a product in no collection.'}
      </p>

      {vocabulary.isError && (
        <p className="field-hint">
          The store&rsquo;s tag list could not be read, so there are no suggestions and no picker.
          Tags can still be typed — spelling must match exactly.
        </p>
      )}
      {update.isError && <FormError error={update.error as Error} />}
    </ChannelSection>
  );
}

/**
 * Apply the channel's tag and custom-field rules to listings that already exist.
 *
 * Creation describes a product once, at birth, so a rule written afterwards
 * reaches nothing already on the storefront. On a tag-driven store that is not
 * cosmetic — an untagged product is in no collection, so it is invisible in
 * the shop while looking perfectly fine in the admin.
 *
 * Safe in both directions, by different means: tags are added and never
 * removed, so one applied by hand survives; a custom field is only ever filled
 * in where the listing has none, since it holds a single value and a rule
 * cannot know the operator hand-picked something else for this one card. Either
 * way a listing that already carries everything is reported as unchanged rather
 * than as work done.
 */
function ListingRuleBackfill({ channel }: { channel: Channel }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const run = useRuleRun(channel.id, channel.capabilities.includes('listing.attributes'));
  const startRun = useStartRuleRun(channel.id);
  const status = run.data ?? null;
  const running = status?.state === 'running';
  const active = running || status?.state === 'paused';
  /**
   * Listings this session has already put through, so successive runs march
   * down the list instead of re-offering the same first batch.
   *
   * Needed because `pending` answers from the *rules*, not from what the store
   * currently carries — it cannot know a listing was just updated, and without
   * this a store with 195 matches would re-select the same 50 every time and
   * the remaining 145 would have to be ticked by hand.
   */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const pending = useChannelPendingAttributes(channel.id, open);
  const backfill = useBackfillAttributes(channel.id);
  /**
   * Only the store can say what a custom field's value means: `custom.game` is
   * a metaobject id, and the name behind it lives in the shop's vocabulary
   * rather than in anything the hub stores. Loaded with the panel, on the same
   * `open` gate as the listings themselves.
   */
  const metaVocab = useChannelMetafields(
    channel.id,
    open && channel.capabilities.includes('listing.metafields'),
  );
  const sectionId = `tag-backfill-${channel.id}`;

  /**
   * "Game = Pokémon" where the store's vocabulary can say so, and
   * `custom.game` where it cannot.
   *
   * The fallback is the point: the vocabulary needs a live read that can fail
   * — a missing scope answers null with no error — and a row that then said
   * nothing at all would look like a listing with no work to do.
   */
  const describeField = (field: { namespace: string; key: string; value: string }): string => {
    const def = (metaVocab.data ?? []).find(
      (d) => d.namespace === field.namespace && d.key === field.key,
    );
    const choice = def?.choices?.find((c) => c.value === field.value);
    if (!def) return `${field.namespace}.${field.key}`;
    return choice ? `${def.name} = ${choice.label}` : def.name;
  };

  // A run of fifty leaves the reader far down a long table, with the result
  // they asked for rendered above them and the next batch's controls out of
  // sight. Scroll back to the section head once the result has painted —
  // in an effect rather than in onSuccess, which fires before the render
  // that adds the result and so would scroll to the wrong height.
  const outcome = backfill.data;
  useEffect(() => {
    if (!outcome) return;
    document.getElementById(sectionId)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [outcome, sectionId]);

  if (!channel.capabilities.includes('listing.attributes')) return null;

  const all = pending.data ?? [];
  // A background run remembers what it applied, for as long as the rules stay
  // the same, so those rows do not come back after a reload.
  const settled = new Set(status?.settledIds ?? []);
  const rows = all.filter((r) => !done.has(r.inventoryItemId) && !settled.has(r.inventoryItemId));
  const finished = done.size + settled.size;
  const chosen = rows.filter((r) => selected.has(r.inventoryItemId));

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_ITEMS) next.add(id);
      return next;
    });

  // Capped at MAX_ITEMS because the server refuses a larger run — a partial
  // batch of storefront writes is indistinguishable from a complete one
  // afterwards. So "all" means "as many as one run may take", and the count
  // beside it says how many are left to go.
  const selectAll = () =>
    setSelected(new Set(rows.slice(0, MAX_ITEMS).map((r) => r.inventoryItemId)));

  const apply = () => {
    setConfirming(false);
    const ids = chosen.map((r) => r.inventoryItemId);
    backfill.mutate(ids, {
      onSuccess: (result) => {
        setSelected(new Set());
        // Everything the server accounted for — changed or already complete —
        // is finished with. Failures stay on the list so they can be retried.
        const settled = [
          ...result.updated.map((r) => r.inventoryItemId),
          ...result.unchanged.map((r) => r.inventoryItemId),
        ];
        setDone((current) => new Set([...current, ...settled]));
      },
    });
  };

  return (
    <ChannelSection
      title="Apply listing rules to existing listings"
      id={sectionId}
      state={
        active ? (
          <span className="summary-state summary-state-quiet">
            {running ? 'applying' : 'paused'} · {status.done} of {status.total}
          </span>
        ) : undefined
      }
    >
      <p className="muted">
        Rules describe a product when it is created, so a rule written later never reaches what is
        already on the storefront. This adds the tags each listing&rsquo;s rules produce, and fills
        in the custom fields it has none of. <strong>Nothing is removed or overwritten</strong> — a
        tag you applied by hand stays, a custom field that already has a value keeps it, and a
        listing that needs nothing is left untouched.
      </p>

      {/* The last run's result sits above the table, not below it: a run of
          fifty is followed by scrolling back here, and a result rendered under
          fifty rows would be behind the reader either way. Here it lands
          beside the controls for the next batch. */}
      {outcome && (
        <div className="import-result">
          <p className={outcome.problems.length > 0 ? 'outcome-conflict' : 'outcome-ok'}>
            {outcome.updated.length} updated
            {outcome.unchanged.length > 0 && `, ${outcome.unchanged.length} already complete`}
            {outcome.problems.length > 0 && `, ${outcome.problems.length} failed`}.
          </p>
          {outcome.updated.slice(0, 10).map((row) => (
            <p key={row.inventoryItemId} className="field-hint">
              {row.name}:{' '}
              {[
                row.added.length > 0 && `tagged ${row.added.join(', ')}`,
                row.metafieldsSet.length > 0 &&
                  `set ${row.metafieldsSet.map(describeField).join('; ')}`,
              ]
                .filter(Boolean)
                .join('; ')}
            </p>
          ))}
          {outcome.updated.length > 10 && (
            <p className="field-hint">…and {outcome.updated.length - 10} more.</p>
          )}
          {outcome.problems.map((p) => (
            <p key={p.inventoryItemId} className="error">
              {p.name ?? p.inventoryItemId}: {p.message}
            </p>
          ))}
        </div>
      )}
      {backfill.isError && <FormError error={backfill.error as Error} />}
      {status && <RuleRunPanel channelInstanceId={channel.id} status={status} />}
      {startRun.isError && <FormError error={startRun.error as Error} />}

      {running ? null : !open ? (
        <button type="button" className="ghost" onClick={() => setOpen(true)}>
          Show listings and what their rules give them
        </button>
      ) : pending.isError ? (
        <p className="field-hint">{(pending.error as Error).message}</p>
      ) : pending.isLoading ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="field-hint">
          {finished > 0
            ? 'Every matching listing has had these rules applied. Nothing left to apply.'
            : 'No linked listing on this channel matches a rule. Nothing to apply.'}
        </p>
      ) : (
        <>
          {/* Select and apply in one row, above the table.
              Applying used to sit under the rows: fine for five, unusable for
              fifty. The operator ran this over 462 listings, and every batch
              meant scrolling the whole table to reach the button and scrolling
              back. Nothing below the fold is needed to decide — the selection
              is made by the button beside it — so the loop now fits in one
              screen, which is also where the result lands after a run. */}
          <div className="inline-form">
            <button type="button" className="ghost" onClick={selectAll}>
              {rows.length > MAX_ITEMS
                ? `Select next ${MAX_ITEMS} of ${rows.length}`
                : `Select all ${rows.length}`}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
            >
              Clear
            </button>
            {confirming ? (
              <>
                <span className="muted">
                  Apply these rules to {chosen.length} listing(s) on the live store?
                </span>
                <button type="button" onClick={apply} disabled={backfill.isPending}>
                  Yes, apply
                </button>
                <button type="button" className="ghost" onClick={() => setConfirming(false)}>
                  No
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={chosen.length === 0 || backfill.isPending}
                onClick={() => setConfirming(true)}
              >
                {backfill.isPending ? 'Applying…' : `Apply to ${chosen.length} listing(s)`}
              </button>
            )}
            {!confirming && !confirmingAll && (
              <button
                type="button"
                disabled={active || backfill.isPending || startRun.isPending}
                onClick={() => setConfirmingAll(true)}
              >
                Apply to all {rows.length}
              </button>
            )}
          </div>

          {confirmingAll && (
            <div className="inline-form">
              <span className="muted">
                Apply these rules to all {rows.length} listing(s) on the live store? It takes
                roughly {Math.max(1, Math.round((rows.length * 0.6) / 60))} minute(s) and carries on
                if you close this page.
              </span>
              <button
                type="button"
                onClick={() => {
                  setConfirmingAll(false);
                  setSelected(new Set());
                  startRun.mutate({ inventoryItemIds: rows.map((r) => r.inventoryItemId) });
                }}
              >
                Yes, apply all
              </button>
              <button type="button" className="ghost" onClick={() => setConfirmingAll(false)}>
                No
              </button>
            </div>
          )}

          <div className="inline-form">
            {rows.length > MAX_ITEMS && (
              <span className="muted">
                A selection takes at most {MAX_ITEMS}; &ldquo;Apply to all&rdquo; does the whole
                list in the background.
              </span>
            )}
            {finished > 0 && <span className="muted">{finished} already applied</span>}
          </div>

          <table className="compact wraps">
            <tbody>
              {rows.map((row) => (
                <tr key={row.inventoryItemId}>
                  <td>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={selected.has(row.inventoryItemId)}
                        onChange={() => toggle(row.inventoryItemId)}
                      />
                      {row.name}
                    </label>
                  </td>
                  <td className="muted">{row.setName ?? ''}</td>
                  <td className="muted">{row.condition}</td>
                  <td>
                    <span className="chips">
                      {row.tags.map((tag) => (
                        <span key={tag} className="chip">
                          {tag}
                        </span>
                      ))}
                      {row.metafields.map((field) => (
                        <span key={field.label} className="chip chip-field">
                          {describeField(field)}
                        </span>
                      ))}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </ChannelSection>
  );
}

/**
 * Run the sold-out sweep for this channel now.
 *
 * The catch-up for the automatic path, which only fires where a push happened:
 * it reaches nothing that sold out before the toggle was turned on, and nothing
 * whose stock reached zero by a route that queued no push. The first run after
 * enabling the toggle is what this is really for.
 *
 * Confirmed before it runs, like every other control here that changes a live
 * storefront — and there is no undo: nothing in the hub ever re-publishes.
 */
function DraftSoldOutNow({ channel }: { channel: Channel }) {
  const [confirming, setConfirming] = useState(false);
  const run = useDraftSoldOut();
  const report = run.data;

  if (!channel.draftAtSellout) return null;

  return (
    <div className="import-result">
      <div className="inline-form">
        {confirming ? (
          <>
            <span className="muted">
              Unpublish every sold-out listing in scope on the live store? You publish them again
              yourself.
            </span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                run.mutate(channel.id);
              }}
              disabled={run.isPending}
            >
              Yes, draft them
            </button>
            <button type="button" className="ghost" onClick={() => setConfirming(false)}>
              No
            </button>
          </>
        ) : (
          <button
            type="button"
            className="ghost"
            disabled={run.isPending}
            onClick={() => setConfirming(true)}
          >
            {run.isPending ? 'Checking…' : 'Draft sold-out listings now'}
          </button>
        )}
      </div>

      {run.isError && <FormError error={run.error as Error} />}

      {report && (
        <>
          <p className={report.problems.length > 0 ? 'outcome-conflict' : 'outcome-ok'}>
            {report.checked} sold-out listing(s) checked, {report.drafted} drafted
            {report.skipped > 0 && `, ${report.skipped} left alone`}
            {report.problems.length > 0 && `, ${report.problems.length} failed`}.
          </p>
          {/* The ones left alone are the interesting half: each carries the
              platform's own reason, which is usually "a sibling variant still
              has copies" — the guard doing its job rather than a failure. */}
          {report.rows
            .filter((row) => !row.drafted)
            .slice(0, 10)
            .map((row) => (
              <p key={row.inventoryItemId} className="field-hint">
                {row.name} ({row.condition}): left alone — {row.reason}
              </p>
            ))}
          {report.problems.map((problem, index) => (
            <p key={index} className="error">
              {problem.message}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

/**
 * Re-push catalogue images to listings the hub already drives.
 *
 * Exists because images improve after creation — the catalogue sources
 * upgraded from thumbnails to full resolution, and listings created before
 * that still show the thumbnail on the storefront. Singles only: a sealed
 * listing's imagery is the operator's own work, matched not created, and is
 * not offered here at all.
 */
function ListingImages({ channel }: { channel: Channel }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  /**
   * Listings already re-pushed this session. Same reason as the tag back-fill:
   * `pending` lists every linked single with a catalogue image and cannot know
   * one was just updated, so without this a store with hundreds of them
   * re-offers the same first batch forever.
   */
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const pending = useChannelPendingImages(channel.id, open);
  const push = usePushListingImages(channel.id);
  const sectionId = `listing-images-${channel.id}`;

  // Back to the section head once the result has painted — after fifty rows
  // the reader is far below both the outcome and the next batch's controls.
  const outcome = push.data;
  useEffect(() => {
    if (!outcome) return;
    document.getElementById(sectionId)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [outcome, sectionId]);

  if (!channel.capabilities.includes('listing.image')) return null;

  const all = pending.data ?? [];
  const rows = all.filter((r) => !done.has(r.inventoryItemId));
  const chosen = rows.filter((r) => selected.has(r.inventoryItemId));

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_ITEMS) next.add(id);
      return next;
    });

  const selectAll = () =>
    setSelected(new Set(rows.slice(0, MAX_ITEMS).map((r) => r.inventoryItemId)));

  const apply = () => {
    setConfirming(false);
    push.mutate(
      chosen.map((r) => r.inventoryItemId),
      {
        onSuccess: (result) => {
          setSelected(new Set());
          // Only the ones that actually succeeded. A failure stays on the
          // list, because its image is still the old one and a retry is the
          // point.
          setDone(
            (current) => new Set([...current, ...result.updated.map((r) => r.inventoryItemId)]),
          );
        },
      },
    );
  };

  return (
    <ChannelSection title="Listing images" id={sectionId}>
      <p className="muted">
        Replace a listing&rsquo;s images with the catalogue&rsquo;s current one — for singles
        created before the image-resolution upgrade, whose storefront photo is still the thumbnail.
        Sealed products are not offered: their photos are yours, not the catalogue&rsquo;s.
      </p>

      {/* Above the table for the same reason as the tag back-fill: the run
          ends by scrolling back here, and a result under fifty rows would be
          behind the reader. */}
      {outcome && (
        <div className="import-result">
          <p className={outcome.problems.length > 0 ? 'outcome-conflict' : 'outcome-ok'}>
            {outcome.updated.length} updated
            {outcome.problems.length > 0 && `, ${outcome.problems.length} failed`}.
          </p>
          {outcome.problems.map((p) => (
            <p key={p.inventoryItemId} className="error">
              {p.name ?? p.inventoryItemId}: {p.message}
            </p>
          ))}
        </div>
      )}
      {push.isError && <FormError error={push.error as Error} />}

      {!open ? (
        <button type="button" className="ghost" onClick={() => setOpen(true)}>
          Show updatable listings
        </button>
      ) : pending.isError ? (
        <p className="field-hint">{(pending.error as Error).message}</p>
      ) : pending.isLoading ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="field-hint">
          {done.size > 0
            ? `All ${done.size} listing(s) have been re-pushed. Nothing left here.`
            : 'No linked singles with a catalogue image on this channel.'}
        </p>
      ) : (
        <>
          {/* Select and apply in one row, above the table.
              Applying used to sit under the rows: fine for five, unusable for
              fifty. The operator ran this over 462 listings, and every batch
              meant scrolling the whole table to reach the button and scrolling
              back. Nothing below the fold is needed to decide — the selection
              is made by the button beside it — so the loop now fits in one
              screen, which is also where the result lands after a run. */}
          <div className="inline-form">
            <button type="button" className="ghost" onClick={selectAll}>
              {rows.length > MAX_ITEMS
                ? `Select next ${MAX_ITEMS} of ${rows.length}`
                : `Select all ${rows.length}`}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setSelected(new Set())}
              disabled={selected.size === 0}
            >
              Clear
            </button>
            {confirming ? (
              <>
                <span className="muted">
                  This replaces each product&rsquo;s photos on the storefront with the catalogue
                  image. The old photos are deleted.
                </span>
                <button type="button" disabled={push.isPending} onClick={apply}>
                  Replace {chosen.length} image{chosen.length === 1 ? '' : 's'}
                </button>
                <button type="button" className="ghost" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={chosen.length === 0 || push.isPending}
                onClick={() => setConfirming(true)}
              >
                Replace {chosen.length} image{chosen.length === 1 ? '' : 's'}…
              </button>
            )}
          </div>

          <div className="inline-form">
            {rows.length > MAX_ITEMS && (
              <span className="muted">
                One run updates at most {MAX_ITEMS}. Apply, then select the next batch — done
                listings drop off this list.
              </span>
            )}
            {done.size > 0 && <span className="muted">{done.size} done so far</span>}
          </div>

          <table className="compact">
            <tbody>
              {rows.map((row) => (
                <tr key={row.inventoryItemId}>
                  <td>
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={selected.has(row.inventoryItemId)}
                        onChange={() => toggle(row.inventoryItemId)}
                      />
                      {row.name}
                    </label>
                  </td>
                  <td className="muted">{row.setName ?? ''}</td>
                  <td className="muted">{row.condition}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </ChannelSection>
  );
}

/**
 * Repricing: keep asking prices tracking the market, under rules the operator
 * sets once.
 *
 * The hub never invents a percentage — a condition with no declared percent is
 * simply never repriced, for the same reason intake never defaults a
 * condition: condition is most of what a single is worth. Moves within the
 * auto-apply threshold happen on the nightly sweep; bigger ones queue here
 * for a human.
 */
function Repricing({ channel }: { channel: Channel }) {
  const update = useUpdateChannel();
  const sweep = useRepriceSweep();
  const sweepStatus = useSweepStatus(channel.capabilities.includes('listing.price'));
  const apply = useApplyProposal();
  const dismiss = useDismissProposal();

  const stored = channel.repricingPolicy;
  const [enabled, setEnabled] = useState(stored.enabled ?? false);
  const [percents, setPercents] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(stored.conditionPercents ?? {}).map(([k, v]) => [k, String(v)]),
    ),
  );
  const [rounding, setRounding] = useState<'none' | '99'>(stored.rounding ?? 'none');
  const [floor, setFloor] = useState(
    stored.floorCents != null ? String(stored.floorCents / 100) : '',
  );
  // Pre-filled from the *effective* limit in each direction, so a policy stored
  // before the split shows the number it is actually enforcing rather than two
  // blanks that would read as "reviews everything". Saving then writes the pair
  // and drops the legacy field, so a policy migrates the first time it is
  // touched — without a migration, since this is a JSON column.
  const [autoUpPct, setAutoUpPct] = useState(
    (stored.autoApplyMaxUpPct ?? stored.autoApplyMaxPct) != null
      ? String(stored.autoApplyMaxUpPct ?? stored.autoApplyMaxPct)
      : '',
  );
  const [autoDownPct, setAutoDownPct] = useState(
    (stored.autoApplyMaxDownPct ?? stored.autoApplyMaxPct) != null
      ? String(stored.autoApplyMaxDownPct ?? stored.autoApplyMaxPct)
      : '',
  );
  const [inStockOnly, setInStockOnly] = useState(stored.inStockOnly ?? false);
  const [minimums, setMinimums] = useState(() =>
    (stored.rarityFloors ?? []).map((f) => ({
      rarity: f.rarity,
      price: (f.floorCents / 100).toFixed(2),
    })),
  );
  const rarities = useRarities(channel.capabilities.includes('listing.price'));

  const proposals = useRepriceProposals(channel.capabilities.includes('listing.price'));
  const mine = (proposals.data ?? []).filter((p) => p.channelInstanceId === channel.id);

  if (!channel.capabilities.includes('listing.price')) return null;

  const sweeping = sweep.isPending || (sweepStatus.data?.running ?? false);
  const last = sweepStatus.data?.last;

  const save = () => {
    const conditionPercents: Record<string, number> = {};
    for (const [condition, raw] of Object.entries(percents)) {
      const value = Number(raw);
      if (raw.trim() !== '' && Number.isFinite(value) && value > 0) {
        conditionPercents[condition] = value;
      }
    }
    update.mutate({
      id: channel.id,
      repricingPolicy: {
        enabled,
        conditionPercents,
        rounding,
        ...(floor.trim() !== '' ? { floorCents: Math.round(Number(floor) * 100) } : {}),
        ...(autoUpPct.trim() !== '' ? { autoApplyMaxUpPct: Number(autoUpPct) } : {}),
        ...(autoDownPct.trim() !== '' ? { autoApplyMaxDownPct: Number(autoDownPct) } : {}),
        ...(stored.minDeltaCents !== undefined ? { minDeltaCents: stored.minDeltaCents } : {}),
        rarityFloors: minimums
          .filter((m) => m.rarity.trim() !== '' && m.price.trim() !== '')
          .map((m) => ({ rarity: m.rarity.trim(), floorCents: Math.round(Number(m.price) * 100) })),
        inStockOnly,
      },
    });
  };

  const setMinimum = (at: number, change: { rarity?: string; price?: string }) =>
    setMinimums(minimums.map((m, i) => (i === at ? { ...m, ...change } : m)));

  return (
    // The reprice_review alert on the Activity page links straight here, so
    // the alert that reports pending proposals lands on the panel that
    // clears them rather than on the top of the card. The hash scroll opens
    // this section as well as the card above it.
    <ChannelSection
      title="Repricing"
      id={`repricing-${channel.id}`}
      state={
        <>
          <span className={`summary-state ${stored.enabled ? 'state-on' : 'state-off'}`}>
            {stored.enabled ? 'On' : 'Off'}
          </span>
          {mine.length > 0 && (
            <span className="summary-state summary-state-quiet">{mine.length} awaiting review</span>
          )}
        </>
      }
    >
      <p className="muted">
        Market prices are pulled daily and asking prices follow them under these rules. Moves within
        the auto-apply line happen on their own; bigger ones wait below for your confirmation. A
        condition with no percentage is never repriced.
      </p>

      <table className="compact fit">
        <tbody>
          {SKU_CONDITIONS.map((condition) => (
            <tr key={condition}>
              <td className="muted">{condition}</td>
              <td>
                <input
                  type="number"
                  min={1}
                  max={500}
                  placeholder="—"
                  value={percents[condition] ?? ''}
                  aria-label={`Percent of market for ${condition}`}
                  onChange={(e) => setPercents({ ...percents, [condition]: e.target.value })}
                />
              </td>
              <td className="muted">% of market</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h4>Minimum price by rarity</h4>
      <p className="field-hint">
        Replaces the general floor below for cards of that rarity. A price under its minimum is
        raised to it on the next sweep without waiting for review.
      </p>
      {minimums.map((minimum, at) => (
        <div className="inline-form" key={at}>
          <input
            list={`rarities-${channel.id}`}
            placeholder="Rarity, e.g. Ultra Rare"
            aria-label="Rarity"
            value={minimum.rarity}
            onChange={(e) => setMinimum(at, { rarity: e.target.value })}
          />
          <span className="muted">at least $</span>
          <input
            type="number"
            step="0.01"
            min={0}
            aria-label={`Minimum price for ${minimum.rarity || 'this rarity'}`}
            value={minimum.price}
            onChange={(e) => setMinimum(at, { price: e.target.value })}
          />
          <button
            type="button"
            className="ghost"
            onClick={() => setMinimums(minimums.filter((_, i) => i !== at))}
          >
            Remove
          </button>
        </div>
      ))}
      <datalist id={`rarities-${channel.id}`}>
        {(rarities.data ?? []).map((r) => (
          <option key={`${r.game ?? ''} ${r.rarity}`} value={r.rarity}>
            {r.game ?? 'No game'} · {r.items} card(s)
          </option>
        ))}
      </datalist>
      <div className="inline-form">
        <button
          type="button"
          className="ghost"
          onClick={() => setMinimums([...minimums, { rarity: '', price: '' }])}
        >
          Add a rarity minimum
        </button>
        {rarities.data?.length === 0 && (
          <span className="field-hint">
            Rarity names appear here after a sweep. You can also type them.
          </span>
        )}
      </div>

      <div className="inline-form">
        <label htmlFor={`rounding-${channel.id}`}>Rounding</label>
        <select
          id={`rounding-${channel.id}`}
          value={rounding}
          onChange={(e) => setRounding(e.target.value as 'none' | '99')}
        >
          <option value="none">exact</option>
          <option value="99">nearest .99</option>
        </select>

        <label htmlFor={`floor-${channel.id}`}>Floor $</label>
        <input
          id={`floor-${channel.id}`}
          type="number"
          step="0.01"
          min={0}
          placeholder="none"
          value={floor}
          onChange={(e) => setFloor(e.target.value)}
        />

        {/* Two lines, not one: a price rising on its own loses a sale, one
            falling on its own gives away margin, and a single tolerance cannot
            express both. Blank means that direction always reviews. */}
        <label htmlFor={`autoup-${channel.id}`}>Auto-apply rises up to %</label>
        <input
          id={`autoup-${channel.id}`}
          type="number"
          min={0}
          placeholder="review all"
          value={autoUpPct}
          onChange={(e) => setAutoUpPct(e.target.value)}
        />

        <label htmlFor={`autodown-${channel.id}`}>Auto-apply drops up to %</label>
        <input
          id={`autodown-${channel.id}`}
          type="number"
          min={0}
          placeholder="review all"
          value={autoDownPct}
          onChange={(e) => setAutoDownPct(e.target.value)}
        />

        <label
          className="inline-check"
          title="Zero-stock items keep their price; market figures are still recorded."
        >
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(e) => setInStockOnly(e.target.checked)}
          />
          In-stock only
        </label>

        <label className="inline-check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enabled
        </label>

        <button type="button" onClick={save} disabled={update.isPending}>
          Save
        </button>
        <button type="button" className="ghost" disabled={sweeping} onClick={() => sweep.mutate()}>
          {sweeping ? 'Sweeping…' : 'Sweep now'}
        </button>
      </div>

      {sweeping && (
        <p className="field-hint">
          This can take several minutes with many listings. You can leave the page.
        </p>
      )}
      {!sweeping && last?.report && (
        <p className="field-hint">
          Last sweep, {new Date(last.finishedAt).toLocaleString()}: {last.report.itemsConsidered}{' '}
          item(s) checked, {last.report.pricesRecorded} price(s) recorded, {last.report.autoApplied}{' '}
          auto-applied, {last.report.proposed} for review
          {last.report.problemCount > 0 && <>, {last.report.problemCount} problem(s)</>}.
        </p>
      )}
      {!sweeping &&
        last?.report?.problems.slice(0, 5).map((p) => (
          <p key={p} className="error">
            {p}
          </p>
        ))}
      {!sweeping && (last?.report?.problems.length ?? 0) > 5 && (
        <details>
          <summary>Show {last!.report!.problems.length - 5} more</summary>
          {last!.report!.problems.slice(5).map((p) => (
            <p key={p} className="error">
              {p}
            </p>
          ))}
        </details>
      )}
      {!sweeping && last?.error && (
        <p className="error">
          Last sweep, {new Date(last.finishedAt).toLocaleString()}, failed: {last.error}
        </p>
      )}

      {mine.length > 0 && (
        <>
          <h4>Awaiting review</h4>
          <table className="compact">
            <tbody>
              {mine.map((proposal) => (
                <tr key={proposal.id}>
                  <td>
                    <span className="cell-title">{proposal.name}</span>
                    <span className="cell-sub">
                      {[proposal.setName, proposal.condition, proposal.printing]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </td>
                  <td>
                    {proposal.currentPrice != null ? formatPrice(proposal.currentPrice) : '—'} →{' '}
                    <strong>{formatPrice(proposal.proposedPrice)}</strong>
                  </td>
                  {/* The links sit against the market figure rather than the
                      name, because that is the number they exist to check:
                      reviewing a price the hub would not apply on its own means
                      going and looking at the market it came from. */}
                  <td className="muted" title={proposal.basis}>
                    market {formatPrice(proposal.marketPrice)}
                    {externalLinks(proposal.externalIds).map((link) => (
                      <a
                        key={link.url}
                        className="market-link"
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {link.label} ↗
                      </a>
                    ))}
                  </td>
                  <td>
                    <button
                      type="button"
                      disabled={apply.isPending}
                      onClick={() => apply.mutate(proposal.id)}
                    >
                      Apply
                    </button>{' '}
                    <button
                      type="button"
                      className="ghost"
                      disabled={dismiss.isPending}
                      onClick={() => dismiss.mutate(proposal.id)}
                    >
                      Dismiss
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {update.isError && <FormError error={update.error as Error} />}
      {(sweep.isError || apply.isError || dismiss.isError) && (
        <FormError error={(sweep.error ?? apply.error ?? dismiss.error) as Error} />
      )}
    </ChannelSection>
  );
}

/**
 * Reconciliation (§6) — does the channel show what we think it shows?
 *
 * Shown only for connectors declaring `reconcile`. A file-based channel is
 * deliberately excluded: its data is only as current as the last human round
 * trip, so there is nothing live to compare against and presenting a
 * "reconcile" button would imply a guarantee it cannot make.
 */
function Reconciliation({ channel }: { channel: Channel }) {
  const reconcile = useReconcileChannel();
  const update = useUpdateChannel();
  const [outcome, setOutcome] = useState<ReconcileOutcome | null>(null);

  if (!channel.capabilities.includes('reconcile')) return null;

  return (
    <ChannelSection
      title="Reconciliation"
      id={`reconciliation-${channel.id}`}
      state={
        channel.reconcileAutoCorrect ? (
          <span className="summary-state summary-state-quiet">auto-correct on</span>
        ) : undefined
      }
    >
      <p className="muted">
        Compares every listing against what we last pushed. Runs nightly on its own;{' '}
        {channel.lastReconciledAt ? (
          <>
            last run{' '}
            <time dateTime={channel.lastReconciledAt}>{formatWhen(channel.lastReconciledAt)}</time>.
          </>
        ) : (
          <>it has not run yet.</>
        )}
      </p>

      <div className="inline-form">
        <button
          type="button"
          onClick={() => {
            setOutcome(null);
            reconcile.mutate(channel.id, { onSuccess: setOutcome });
          }}
          disabled={reconcile.isPending}
        >
          {reconcile.isPending ? 'Checking…' : 'Reconcile now'}
        </button>

        <label className="inline-check">
          <input
            type="checkbox"
            checked={channel.reconcileAutoCorrect}
            disabled={update.isPending}
            onChange={(event) =>
              update.mutate({ id: channel.id, reconcileAutoCorrect: event.target.checked })
            }
          />
          Re-push automatically when quantities differ
        </label>
      </div>

      <p className="field-hint">
        Auto-correction only ever pushes our numbers to the channel. The ledger is never rewritten
        from a channel, so a platform reporting a wrong figure cannot become the source of truth.
      </p>

      {reconcile.isError && <FormError error={reconcile.error as Error} />}
      {outcome && <ReconcileResult outcome={outcome} />}
    </ChannelSection>
  );
}

function ReconcileResult({ outcome }: { outcome: ReconcileOutcome }) {
  const { report } = outcome;

  return (
    <div className="import-result">
      <p className="field-hint">
        {report.drifts.length === 0 ? (
          <>
            <strong>Everything matches.</strong> Checked {report.checked} listing
            {report.checked === 1 ? '' : 's'}.
          </>
        ) : (
          <>
            <strong>
              {report.drifts.length} of {report.checked} listing
              {report.checked === 1 ? '' : 's'} differ.
            </strong>
            {outcome.corrected > 0 && ` Re-pushed ${outcome.corrected}.`}
          </>
        )}
        {report.pending.length > 0 && (
          <>
            {' '}
            {report.pending.length} still waiting on a push that has not landed — the channel is
            showing what we last told it, not what the ledger says now.
          </>
        )}
      </p>

      {report.drifts.length > 0 && (
        <details open>
          <summary>What differs</summary>
          <p className="field-hint">
            Where the channel is the one that is right, set the ledger to its figure — it records a
            stock movement and, for a pooled item, pushes the corrected number to its channels.
          </p>
          <table className="compact">
            <thead>
              <tr>
                <th>Listing</th>
                <th>Finding</th>
                <th>We pushed</th>
                <th>Channel shows</th>
                <th>Correct the ledger</th>
              </tr>
            </thead>
            <tbody>
              {report.drifts.slice(0, 50).map((drift) => (
                <DriftRow
                  key={`${drift.allocationId}-${drift.kind}`}
                  drift={drift}
                  channelName={outcome.channelName}
                />
              ))}
            </tbody>
          </table>
        </details>
      )}

      {report.unmanaged.length > 0 && (
        <details>
          <summary>
            {report.unmanaged.length} listing{report.unmanaged.length === 1 ? '' : 's'} on the
            channel we do not manage
          </summary>
          <p className="field-hint">
            Not a fault — you can list things outside the hub. Shown because it is the only signal
            that the two sides disagree about what exists.
          </p>
          <ul>
            {report.unmanaged.slice(0, 50).map((id) => (
              <li key={id}>
                <code>{id}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * One drift row, with the control to correct the ledger from it.
 *
 * The correction is offered only for a `quantity` drift that carries an item
 * id: a `missing`, `inactive` or `price` finding has no channel quantity to
 * adopt. The input defaults to what the channel shows, so the common case —
 * "the channel is right" — is one click, while still allowing a different count
 * to be typed. Setting it writes the ledger through the same path any stock
 * edit uses, records a `reconcile` movement, and leaves the row marked done;
 * the drift clears on the next run.
 */
function DriftRow({ drift, channelName }: { drift: Drift; channelName: string }) {
  const setLedger = useSetLedgerQuantity();
  const [value, setValue] = useState(drift.theirs != null ? String(drift.theirs) : '');

  const canCorrect = drift.kind === 'quantity' && Boolean(drift.inventoryItemId);
  const parsed = Number(value);
  const valid = value !== '' && Number.isInteger(parsed) && parsed >= 0;

  return (
    <tr>
      <td>
        {/* Lead with the product, not its platform id: a `gid://…` tells an
            operator nothing. The id stays, de-emphasised, because it is still
            what support and the platform key on. */}
        <span className="cell-title">{drift.name ?? drift.externalListingId}</span>
        <span className="cell-sub">
          {[drift.setName, drift.condition].filter(Boolean).join(' · ')}
          {drift.name && <code className="muted"> {drift.externalListingId}</code>}
        </span>
      </td>
      <td>{describeDriftKind(drift.kind)}</td>
      <td>{drift.ours ?? '—'}</td>
      <td>{drift.theirs ?? '—'}</td>
      <td>
        {!canCorrect ? (
          <span className="muted">—</span>
        ) : setLedger.isSuccess ? (
          <span className="muted">✓ Ledger set to {setLedger.variables?.quantityOnHand}</span>
        ) : (
          <div className="inline-form">
            <input
              type="number"
              min={0}
              step={1}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-label={`On-hand for ${drift.name ?? drift.externalListingId}`}
              style={{ width: '5rem' }}
            />
            <button
              type="button"
              disabled={!valid || setLedger.isPending}
              onClick={() =>
                setLedger.mutate({
                  id: drift.inventoryItemId!,
                  quantityOnHand: parsed,
                  note: `Set to match ${channelName} during reconcile`,
                })
              }
            >
              {setLedger.isPending ? 'Saving…' : 'Set ledger'}
            </button>
          </div>
        )}
        {setLedger.isError && <span className="error">{(setLedger.error as Error).message}</span>}
      </td>
    </tr>
  );
}

/** Relative for the recent past, absolute once it stops being useful. */
function formatWhen(iso: string): string {
  const then = new Date(iso);
  const minutes = Math.round((Date.now() - then.getTime()) / 60_000);

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

  return then.toLocaleString();
}

/**
 * The manual sync loop for a file-based channel (ADR 0002).
 *
 * A channel with no usable API still has a sync loop; the operator is the
 * transport. This is deliberately the most explanatory part of the page,
 * because unlike a webhook — which either fires or does not — a file round trip
 * only works if someone knows the order to do it in and how often.
 *
 * Rendered from declared capabilities, not from the connector key. A community
 * connector for any marketplace without an API gets this UI for free.
 */
function FileTransport({ channel }: { channel: Channel }) {
  const canExport = channel.capabilities.includes('listing.export');
  const canImportOrders = channel.capabilities.includes('orders.import');
  const canImportInventory = channel.capabilities.includes('inventory.import');

  const exportFile = useExportChannel();
  const importFile = useImportChannelFile();

  const [summary, setSummary] = useState<ImportSummary | null>(null);

  if (!canExport && !canImportOrders && !canImportInventory) return null;

  return (
    // Open by default, unlike the rest: a manual channel's file round trip is
    // the only way its data moves at all, so it is the card's main action
    // rather than a setting to revisit.
    <ChannelSection title="Manual sync" defaultOpen>
      <p className="muted">
        This channel has no API, so data moves by file. Upload the sales export{' '}
        <strong>before</strong> you ship — a pull sheet only lists orders still awaiting fulfilment,
        so anything already shipped has dropped off it and will never be recorded. Re-uploading the
        same file is always safe.
      </p>

      {canExport && (
        <p className="field-hint">
          This download sets <strong>prices only</strong>. To take off cards sold elsewhere, compare
          their inventory export under <em>Compare &amp; link listings</em> below: it makes a
          separate upload file that lowers quantities.
        </p>
      )}

      <div className="inline-form">
        {canExport && (
          <button
            type="button"
            onClick={() => {
              setSummary(null);
              exportFile.mutate(channel.id);
            }}
            disabled={exportFile.isPending}
          >
            {exportFile.isPending ? 'Preparing…' : 'Download prices'}
          </button>
        )}

        {canImportOrders && (
          <UploadButton
            label="Upload sales export"
            kind="orders"
            channelId={channel.id}
            pending={importFile.isPending}
            onUpload={(args) =>
              importFile.mutate(args, { onSuccess: setSummary, onError: () => setSummary(null) })
            }
          />
        )}

        {canImportInventory && (
          <UploadButton
            label="Upload inventory export"
            kind="inventory"
            channelId={channel.id}
            pending={importFile.isPending}
            onUpload={(args) =>
              importFile.mutate(args, { onSuccess: setSummary, onError: () => setSummary(null) })
            }
          />
        )}
      </div>

      {exportFile.isError && <FormError error={exportFile.error as Error} />}
      {importFile.isError && <FormError error={importFile.error as Error} />}

      {exportFile.isSuccess && exportFile.data && (
        <p className="field-hint">
          Downloaded <code>{exportFile.data.filename}</code> — {exportFile.data.listings} allocation
          {exportFile.data.listings === 1 ? '' : 's'} on this channel.
          {exportFile.data.unmapped > 0 && (
            <>
              {' '}
              <strong>
                {exportFile.data.unmapped} not included: no listing id on this platform yet.
              </strong>{' '}
              Create those listings on the platform, then paste their ids onto the allocations —
              matching by name would be a guess about which printing you meant.
            </>
          )}
        </p>
      )}

      {summary && <ImportResult summary={summary} />}
    </ChannelSection>
  );
}

/**
 * Compare a file channel's inventory export with the ledger, and link listings.
 *
 * Separate from the manual-sync upload above because it answers a different
 * question: not "what changed" but "which of these listings does the hub drive,
 * and which could it". Rendered from the capability, like everything here.
 */
function ListingComparison({ channel }: { channel: Channel }) {
  if (!channel.capabilities.includes('inventory.import')) return null;
  return (
    <ChannelSection title="Compare & link listings">
      <ExportComparison channelId={channel.id} />
    </ChannelSection>
  );
}

function UploadButton({
  label,
  kind,
  channelId,
  pending,
  onUpload,
}: {
  label: string;
  kind: ImportKind;
  channelId: string;
  pending: boolean;
  onUpload: (args: { id: string; kind: ImportKind; file: File }) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <button
        type="button"
        className="ghost"
        onClick={() => input.current?.click()}
        disabled={pending}
      >
        {pending ? 'Reading…' : label}
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset first: picking the same file twice fires no change event
          // otherwise, and re-uploading is a thing operators legitimately do.
          event.target.value = '';
          if (file) onUpload({ id: channelId, kind, file });
        }}
      />
    </>
  );
}

/**
 * What the upload actually did.
 *
 * The two kinds mean different things and are not collapsed into one message:
 * an orders import moves stock, an inventory import only reports. Saying so
 * plainly is the difference between an operator trusting this loop and quietly
 * double-checking everything by hand.
 */
function ImportResult({ summary }: { summary: ImportSummary }) {
  const isOrders = summary.kind === 'orders';

  return (
    <div className="import-result">
      {summary.duplicate ? (
        <p className="field-hint">
          <strong>Already uploaded.</strong> This exact file has been processed before, so nothing
          was recorded twice.
        </p>
      ) : isOrders ? (
        <p className="field-hint">
          {summary.queued ? (
            <>
              <strong>
                {summary.recordCount} sale{summary.recordCount === 1 ? '' : 's'} queued
              </strong>{' '}
              from <code>{summary.filename}</code>. Stock updates in the background; sales already
              recorded are skipped.
            </>
          ) : (
            <>
              Nothing was recorded from <code>{summary.filename}</code>.
            </>
          )}
        </p>
      ) : (
        <p className="field-hint">
          Read {summary.recordCount} listing{summary.recordCount === 1 ? '' : 's'} from{' '}
          <code>{summary.filename}</code>.{' '}
          {summary.unmappedCount
            ? `${summary.unmappedCount} are not linked to anything here — "Compare & link listings" below can link them. `
            : ''}
          <strong>Nothing was changed</strong> — an inventory export is a report.
        </p>
      )}

      {summary.differences && summary.differences.length > 0 && (
        <details>
          <summary>
            {summary.differences.length} listing
            {summary.differences.length === 1 ? '' : 's'} differ from our records
          </summary>
          <table className="compact">
            <thead>
              <tr>
                <th>Listing</th>
                <th>On the platform</th>
                <th>We believe</th>
              </tr>
            </thead>
            <tbody>
              {summary.differences.slice(0, 50).map((row) => (
                <tr key={row.externalListingId}>
                  <td>
                    <code>{row.externalListingId}</code>
                  </td>
                  <td>{row.platformQuantity}</td>
                  <td>{row.believedQuantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}

      {summary.problems.length > 0 && (
        <details>
          <summary>
            {summary.problems.length} problem{summary.problems.length === 1 ? '' : 's'} in this file
          </summary>
          <ul className="error">
            {summary.problems.slice(0, 50).map((problem, index) => (
              <li key={`${problem.line ?? 'file'}-${index}`}>
                {problem.line ? `Line ${problem.line}: ` : ''}
                {problem.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Surfaces the per-field issues the server returns for an invalid config,
 * rather than the single summary line.
 *
 * "Channel configuration is incomplete" tells an operator nothing; "Shop domain
 * is not in the expected format" tells them what to fix.
 */
function FormError({ error }: { error: Error }) {
  const issues = error instanceof ApiError ? error.issues : [];

  if (issues.length === 0) return <p className="error">{error.message}</p>;

  return (
    <>
      <p className="error">{error.message}</p>
      <ul className="error">
        {issues.map((issue, index) => (
          <li key={issue.field ?? index}>{issue.message}</li>
        ))}
      </ul>
    </>
  );
}
