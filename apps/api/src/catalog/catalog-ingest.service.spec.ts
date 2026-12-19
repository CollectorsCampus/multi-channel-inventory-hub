import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@hub/db';
import type { CatalogCandidate, CatalogSource } from '@hub/connector-sdk';
import { CatalogIngestService } from './catalog-ingest.service';
import { IntakeService } from '../inventory/intake.service';
import { AlertsService } from '../sync/alerts.service';
import { InventoryService } from '../inventory/inventory.service';
import { CatalogService } from './catalog.service';
import type { CatalogSourceRegistry } from './catalog-source-registry.service';
import type { CatalogCredentialsService } from './catalog-credentials.service';
import type { PrismaService } from '../prisma/prisma.service';

/** None of these sources declare `secretFields`, so this never touches CredentialStore. */
const noCredentials = { loadSecrets: async () => ({}) } as unknown as CatalogCredentialsService;

/**
 * Ingest against a real database.
 *
 * The properties worth testing are all about running it twice: an ingest is a
 * re-read of an authoritative source, so it happens repeatedly and must not
 * duplicate an item, must not churn rows that did not change, and must not lose
 * a whole run to one unreadable set.
 */

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const card = (over: Partial<CatalogCandidate> = {}): CatalogCandidate => ({
  sourceId: '100',
  name: 'Pikachu ex',
  game: 'Pokemon',
  setName: 'Surging Sparks',
  externalIds: { tcgcsv: '100', tcgplayer: '100' },
  ...over,
});

let prisma: PrismaClient;
let ingest: CatalogIngestService;
let listSets: ReturnType<typeof vi.fn>;
let fetchSet: ReturnType<typeof vi.fn>;

describeDb('CatalogIngestService', () => {
  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    await prisma.stockMovement.deleteMany();
    await prisma.channelAllocation.deleteMany();
    await prisma.inventoryItem.deleteMany();
    await prisma.sku.deleteMany();
    await prisma.catalogExternalRef.deleteMany();
    await prisma.catalogItem.deleteMany();

    listSets = vi.fn(async () => [
      { setId: '3:1', name: 'Surging Sparks', game: 'Pokemon' },
      { setId: '3:2', name: 'Prismatic Evolutions', game: 'Pokemon' },
    ]);
    fetchSet = vi.fn(async (_ctx: unknown, setId: string) =>
      setId === '3:1'
        ? [card(), card({ sourceId: '101', name: 'Charizard ex', externalIds: { tcgcsv: '101' } })]
        : [
            card({
              sourceId: '200',
              name: 'Eevee',
              setName: 'Prismatic Evolutions',
              externalIds: { tcgcsv: '200' },
            }),
          ],
    );

    const source = {
      key: 'tcgcsv',
      displayName: 'tcgcsv',
      games: [],
      search: vi.fn(async () => []),
      listSets,
      fetchSet,
    } as unknown as CatalogSource;

    const registry = { get: vi.fn(() => source) } as unknown as CatalogSourceRegistry;
    const catalog = {} as unknown as CatalogService;
    const inventory = new InventoryService(prisma as unknown as PrismaService);
    const intake = new IntakeService(
      prisma as unknown as PrismaService,
      catalog,
      inventory,
      new AlertsService(prisma as unknown as PrismaService),
    );

    ingest = new CatalogIngestService(registry, intake, noCredentials);
  });

  it('creates a catalog item per product, with its external ids', async () => {
    const report = await ingest.ingest({ sourceKey: 'tcgcsv' });

    expect(report.sets).toBe(2);
    expect(report.products).toBe(3);
    expect(report.created).toBe(3);
    expect(await prisma.catalogItem.count()).toBe(3);

    // Both namespaces recorded, which is what a future TCGPlayer listing is
    // matched on.
    const refs = await prisma.catalogExternalRef.findMany({ where: { externalId: '100' } });
    expect(refs.map((r) => r.source).sort()).toEqual(['tcgcsv', 'tcgplayer']);
  });

  /** The property that makes a scheduled ingest safe to run nightly. */
  it('is idempotent: a second run creates nothing and changes nothing', async () => {
    await ingest.ingest({ sourceKey: 'tcgcsv' });
    const again = await ingest.ingest({ sourceKey: 'tcgcsv' });

    expect(again.created).toBe(0);
    expect(again.refreshed).toBe(0);
    expect(again.unchanged).toBe(3);
    expect(await prisma.catalogItem.count()).toBe(3);
  });

  /**
   * Fill-empty-only: refresh never rewrites a value some source already set. A
   * second ingesting source that spells names differently — CardTrader vs
   * tcgcsv — must not relabel the catalogue, so a changed name is ignored.
   */
  it('does not overwrite a name that changed at the source', async () => {
    await ingest.ingest({ sourceKey: 'tcgcsv' });

    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ name: 'Pikachu ex (Full Art)' })] : [],
    );

    const again = await ingest.ingest({ sourceKey: 'tcgcsv' });

    // Nothing to fill — the name was already set — so nothing is written.
    expect(again.refreshed).toBe(0);
    const item = await prisma.catalogItem.findFirstOrThrow({
      where: { externalRefs: { some: { source: 'tcgcsv', externalId: '100' } } },
    });
    expect(item.name).toBe('Pikachu ex');
    expect(item.searchName).toBe('pikachu ex');
  });

  /**
   * The other half of fill-empty-only: a genuinely blank field is a pure
   * improvement to complete, so a later source that supplies one still fills it.
   */
  it('backfills a descriptive field that was previously empty', async () => {
    // Create the item carrying no set name.
    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ setName: undefined })] : [],
    );
    await ingest.ingest({ sourceKey: 'tcgcsv' });

    const before = await prisma.catalogItem.findFirstOrThrow({
      where: { externalRefs: { some: { source: 'tcgcsv', externalId: '100' } } },
    });
    expect(before.setName).toBeNull();

    // A later run supplies the set name.
    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ setName: 'Surging Sparks' })] : [],
    );
    const again = await ingest.ingest({ sourceKey: 'tcgcsv' });

    expect(again.refreshed).toBe(1);
    const after = await prisma.catalogItem.findFirstOrThrow({ where: { id: before.id } });
    expect(after.setName).toBe('Surging Sparks');
  });

  /**
   * The collector number rides the same fill-empty rule, and the backfill path
   * is how the whole existing catalogue gets numbers: the column starts null
   * everywhere, so a re-ingest of an already-held set fills it — and a stored
   * one is never rewritten, since cross-source equality is the field's whole
   * job and sources disagree about zero-padding.
   */
  it('backfills the collector number on re-ingest, and never rewrites one', async () => {
    // Created before the field existed, effectively: no number supplied.
    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ collectorNumber: undefined })] : [],
    );
    await ingest.ingest({ sourceKey: 'tcgcsv' });

    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ collectorNumber: '013/094' })] : [],
    );
    const filled = await ingest.ingest({ sourceKey: 'tcgcsv' });
    expect(filled.refreshed).toBe(1);

    const item = await prisma.catalogItem.findFirstOrThrow({
      where: { externalRefs: { some: { source: 'tcgcsv', externalId: '100' } } },
    });
    expect(item.collectorNumber).toBe('013/094');

    // A source now spelling it differently must not win.
    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
      setId === '3:1' ? [card({ collectorNumber: '13/94' })] : [],
    );
    const again = await ingest.ingest({ sourceKey: 'tcgcsv' });
    expect(again.refreshed).toBe(0);
    const after = await prisma.catalogItem.findFirstOrThrow({ where: { id: item.id } });
    expect(after.collectorNumber).toBe('013/094');
  });

  /**
   * A full-game ingest is minutes of downloads. Discarding all of it because one
   * file 404s would make the feature unusable exactly when a source is flaky.
   */
  it('reports a failed set and still ingests the rest', async () => {
    fetchSet.mockImplementation(async (_ctx: unknown, setId: string) => {
      if (setId === '3:1') throw new Error('tcgcsv responded 404');
      return [card({ sourceId: '200', name: 'Eevee', externalIds: { tcgcsv: '200' } })];
    });

    const report = await ingest.ingest({ sourceKey: 'tcgcsv' });

    expect(report.problems).toHaveLength(1);
    expect(report.problems[0]?.message).toMatch(/404/);
    expect(report.sets).toBe(1);
    expect(report.created).toBe(1);
  });

  it('ingests only the sets asked for', async () => {
    const report = await ingest.ingest({ sourceKey: 'tcgcsv', setIds: ['3:2'] });

    expect(report.sets).toBe(1);
    expect(fetchSet).toHaveBeenCalledTimes(1);
    expect(await prisma.catalogItem.count()).toBe(1);
  });

  /**
   * Refused rather than truncated: a catalog that looks complete and is not is
   * worse than an error a caller has to answer.
   */
  it('refuses a run wider than the set cap instead of truncating it', async () => {
    await expect(ingest.ingest({ sourceKey: 'tcgcsv', maxSets: 1 })).rejects.toThrow(
      /above the limit/i,
    );

    expect(fetchSet).not.toHaveBeenCalled();
    expect(await prisma.catalogItem.count()).toBe(0);
  });

  it('refuses a source that cannot enumerate its sets', async () => {
    const registry = {
      get: vi.fn(() => ({ key: 'scryfall', displayName: 'Scryfall', games: [], search: vi.fn() })),
    } as unknown as CatalogSourceRegistry;
    const inventory = new InventoryService(prisma as unknown as PrismaService);
    const intake = new IntakeService(
      prisma as unknown as PrismaService,
      {} as unknown as CatalogService,
      inventory,
      new AlertsService(prisma as unknown as PrismaService),
    );

    const limited = new CatalogIngestService(registry, intake, noCredentials);

    await expect(limited.ingest({ sourceKey: 'scryfall' })).rejects.toThrow(/does not enumerate/i);
  });

  /**
   * The point of ingesting, and a failure reproduced on a live run: tcgcsv's
   * `fetchById` resolves only from sets read into memory, so every confirmation
   * after a container restart failed with "tcgcsv has no product …". An ingested
   * product must resolve from the database with the source never consulted.
   */
  describe('local-first resolution', () => {
    it('resolves an ingested product without asking the source', async () => {
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const fetchById = vi.fn(async () => null);
      const source = {
        key: 'tcgcsv',
        displayName: 'tcgcsv',
        games: [],
        search: vi.fn(async () => []),
        fetchById,
      } as unknown as CatalogSource;

      const catalog = new CatalogService(
        { get: vi.fn(() => source) } as unknown as CatalogSourceRegistry,
        prisma as unknown as PrismaService,
        noCredentials,
      );

      const found = await catalog.fetchCandidate('tcgcsv', '100');

      expect(found?.name).toBe('Pikachu ex');
      expect(found?.setName).toBe('Surging Sparks');
      // Every id the item carries, so callers keep backfilling as before.
      expect(found?.externalIds).toMatchObject({ tcgcsv: '100', tcgplayer: '100' });
      // The whole point: no network call, cold index or not.
      expect(fetchById).not.toHaveBeenCalled();
    });

    it('still falls back to the source for a product never ingested', async () => {
      const fetchById = vi.fn(async () => ({
        sourceId: '999',
        name: 'Not Ingested',
        externalIds: { tcgcsv: '999' },
      }));
      const source = {
        key: 'tcgcsv',
        displayName: 'tcgcsv',
        games: [],
        search: vi.fn(async () => []),
        fetchById,
      } as unknown as CatalogSource;

      const catalog = new CatalogService(
        { get: vi.fn(() => source) } as unknown as CatalogSourceRegistry,
        prisma as unknown as PrismaService,
        noCredentials,
      );

      const found = await catalog.fetchCandidate('tcgcsv', '999');

      expect(found?.name).toBe('Not Ingested');
      expect(fetchById).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * The half of the ingest that makes it useful rather than merely durable.
   * tcgcsv refuses an un-narrowed search, so before this a caller had to already
   * know a set name to find anything in it.
   */
  describe('local search', () => {
    const service = () =>
      new CatalogService(
        {
          get: vi.fn(() => ({ key: 'tcgcsv', displayName: 'tcgcsv', games: [], search: vi.fn() })),
        } as unknown as CatalogSourceRegistry,
        prisma as unknown as PrismaService,
        noCredentials,
      );

    it('lists the sets held, with counts, needing no set name', async () => {
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const sets = await service().listLocalSets('Pokemon');

      expect(sets).toEqual([
        { game: 'Pokemon', setName: 'Prismatic Evolutions', items: 1 },
        { game: 'Pokemon', setName: 'Surging Sparks', items: 2 },
      ]);
    });

    it('searches by name within the local catalog', async () => {
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const found = await service().searchLocal({ text: 'charizard' });

      expect(found).toHaveLength(1);
      expect(found[0]?.name).toBe('Charizard ex');
    });

    /**
     * Sources store a set under its catalogue name while an operator types the
     * one on the box. Without containment the local catalog misses on the
     * spelling people actually use and silently falls through to the network.
     */
    it('finds a set by the name an operator would type, not just the stored one', async () => {
      fetchSet.mockImplementation(async (_ctx: unknown, setId: string) =>
        setId === '3:1' ? [card({ setName: 'SV08: Surging Sparks' })] : [],
      );
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const natural = await service().searchLocal({ text: '', setName: 'Surging Sparks' });
      const exact = await service().searchLocal({ text: '', setName: 'SV08: Surging Sparks' });

      expect(natural).toHaveLength(1);
      expect(exact).toHaveLength(1);
      expect(natural[0]?.setName).toBe('SV08: Surging Sparks');
    });

    /** Browsing: no text at all, the set is the filter. */
    it('returns a whole set when given no text', async () => {
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const found = await service().searchLocal({ text: '', setName: 'Surging Sparks' });

      expect(found).toHaveLength(2);
      expect(found.map((c) => c.name).sort()).toEqual(['Charizard ex', 'Pikachu ex']);
    });

    /**
     * A candidate needs one `(sourceKey, sourceId)` pair, because that pair is
     * what `fetchCandidate` is later asked to re-verify — and an ingested item
     * carries two.
     */
    it('attributes a candidate to one source, preferring the re-fetchable one', async () => {
      await ingest.ingest({ sourceKey: 'tcgcsv' });

      const [found] = await service().searchLocal({ text: 'pikachu' });

      expect(found?.sourceKey).toBe('tcgcsv');
      expect(found?.sourceId).toBe('100');
      // Still carries every id, so linking keeps backfilling as before.
      expect(found?.externalIds).toMatchObject({ tcgcsv: '100', tcgplayer: '100' });
    });
  });

  /**
   * Reported by the operator: typing "Lorcana" — the word on every box — into the
   * manual-link panel found nothing, because tcgcsv stores the game as
   * "Lorcana TCG" and the filter was an exact, case-sensitive match. The page
   * then blamed the set for not being ingested.
   */
  describe('local search by game and id', () => {
    const service = () =>
      new CatalogService(
        { get: vi.fn() } as unknown as CatalogSourceRegistry,
        prisma as unknown as PrismaService,
        noCredentials,
      );

    const seed = async (
      name: string,
      game: string,
      refs: Array<[string, string]>,
      setName = 'Some Set',
    ) =>
      prisma.catalogItem.create({
        data: {
          name,
          searchName: name.toLowerCase(),
          game,
          setName,
          externalRefs: { create: refs.map(([source, externalId]) => ({ source, externalId })) },
        },
      });

    beforeEach(async () => {
      await seed('Amethyst Booster Pack', 'Lorcana TCG', [
        ['tcgcsv', '9001'],
        ['tcgplayer', '9001'],
      ]);
      await seed('Amethyst Charm', 'Magic', [['scryfall', 'abc']]);
    });

    it.each(['Lorcana', 'lorcana', 'LORCANA TCG', 'Lorcana TCG!'])(
      'finds a game typed as %s',
      async (typed) => {
        const found = await service().searchLocal({ text: 'amethyst', game: typed });

        expect(found.map((c) => c.name)).toEqual(['Amethyst Booster Pack']);
      },
    );

    it('does not widen an exact game to others that merely contain it', async () => {
      await seed('Amethyst Deck', 'Magic: Arena', [['scryfall', 'def']]);

      const found = await service().searchLocal({ text: 'amethyst', game: 'Magic' });

      expect(found.map((c) => c.name)).toEqual(['Amethyst Charm']);
    });

    it('still matches nothing for a game that does not exist', async () => {
      expect(await service().searchLocal({ text: 'amethyst', game: 'Yu-Gi-Oh' })).toEqual([]);
    });

    it('finds an item by its TCGPlayer product id', async () => {
      const found = await service().findLocalByExternalId(' 9001 ');

      expect(found).toHaveLength(1);
      expect(found[0]?.name).toBe('Amethyst Booster Pack');
      expect(found[0]?.sourceId).toBe('9001');
    });

    /** CardTrader's and Cardmarket's ids are plain integers too. */
    it('does not offer another source’s product that shares the number', async () => {
      await seed('Unrelated Card', 'Magic', [['cardtrader', '5555']]);

      expect(await service().findLocalByExternalId('5555')).toEqual([]);
    });

    it('finds nothing for an unknown or blank id', async () => {
      expect(await service().findLocalByExternalId('424242')).toEqual([]);
      expect(await service().findLocalByExternalId('  ')).toEqual([]);
    });
  });

  /** Linking is identity. An ingest must never look like stock arriving. */
  it('credits no stock and records no movement', async () => {
    await ingest.ingest({ sourceKey: 'tcgcsv' });

    expect(await prisma.inventoryItem.count()).toBe(0);
    expect(await prisma.sku.count()).toBe(0);
    expect(await prisma.stockMovement.count()).toBe(0);
  });
});
