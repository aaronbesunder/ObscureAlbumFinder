import type { Album, SearchOptions } from '../discogs';

type Mod = typeof import('../discogs');
let mod: Mod;

const opts: SearchOptions = {
  genre: 'Rock', style: 'Prog Rock', format: 'album',
  maxHave: 200, minRating: 3.5, maxResults: 50, token: 'tok',
};

const res = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body } as Response);

const release = (over: Record<string, unknown> = {}) => ({
  title: 'Good Album',
  artists: [{ id: 5, name: 'Band' }],
  year: 1974,
  community: { have: 10, want: 3, rating: { average: 4.5, count: 30 } },
  formats: [{ name: 'Vinyl', descriptions: ['LP', 'Album'] }],
  ...over,
});

const album = (o: Partial<Album> = {}): Album => ({
  title: 'T', artist: 'A', year: 1975, have: 50, want: 1, avg_rating: 4, rating_count: 20,
  url: '', cover: '', genres: [], styles: [], label: '', country: '', format: '',
  format_tags: ['Album'], released: '', tracklist: [], lowest_price: null, num_for_sale: 0, ...o,
});

type Master = { id: number; title?: string; have?: number };
type Calls = { url: string; t: number }[];

// Fake Discogs API. Master N has main release N*10; releases[N] overrides master N's release.
function mockApi(masters: Master[], releases: Record<number, any> = {}, failMaster: number[] = []) {
  const calls: Calls = [];
  (globalThis as any).fetch = jest.fn(async (input: any) => {
    const url = String(input);
    calls.push({ url, t: Date.now() });
    if (url.includes('/database/search')) {
      return res({
        pagination: { pages: 1 },
        results: masters.map((m) => ({
          id: m.id, title: m.title ?? `Band - Album ${m.id}`, community: { have: m.have ?? 10 },
        })),
      });
    }
    const mm = url.match(/\/masters\/(\d+)/);
    if (mm) {
      const id = Number(mm[1]);
      return failMaster.includes(id) ? res({}, 500) : res({ main_release: id * 10 });
    }
    const rm = url.match(/\/releases\/(\d+)/);
    if (rm) {
      const id = Number(rm[1]) / 10;
      return res(releases[id] ?? release({ title: `Album ${id}` }));
    }
    return res({}, 404);
  });
  return calls;
}

const masterCalls = (calls: Calls) => calls.filter((c) => /\/masters\/\d+/.test(c.url));
const masterIds = (calls: Calls) => masterCalls(calls).map((c) => Number(c.url.match(/masters\/(\d+)/)![1]));

// Runs a search with fake timers and captures results instead of throwing
async function run(o: Partial<SearchOptions> = {}, stop: (found: Album[]) => boolean = () => false) {
  const found: Album[] = [];
  const logs: string[] = [];
  const settled = mod
    .findObscureAlbums({ ...opts, ...o }, (m) => logs.push(m), () => stop(found), (a) => found.push(a))
    .then((r) => ({ ok: true as const, r }), (e: Error) => ({ ok: false as const, e }));
  await jest.runAllTimersAsync();
  return { found, logs, out: await settled };
}

beforeEach(async () => {
  jest.useFakeTimers();
  jest.resetModules(); // fresh module = fresh throttle state for every test
  mod = await import('../discogs');
  jest.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('pacing and retries', () => {
  it('starts requests at least 1050ms apart', async () => {
    const calls = mockApi([{ id: 1 }, { id: 2 }, { id: 3 }]);
    await run();
    const gaps = calls.slice(1).map((c, i) => c.t - calls[i].t);
    expect(gaps.length).toBeGreaterThan(3);
    gaps.forEach((g) => expect(g).toBeGreaterThanOrEqual(1050));
  });

  it('waits 15s after a 429, then succeeds on retry', async () => {
    const calls = mockApi([{ id: 1 }]);
    const inner = (globalThis as any).fetch as jest.Mock;
    let first = true;
    (globalThis as any).fetch = jest.fn(async (u: any) => {
      if (first) {
        first = false;
        calls.push({ url: String(u), t: Date.now() });
        return res({}, 429);
      }
      return inner(u);
    });
    const { found } = await run();
    expect(calls[1].t - calls[0].t).toBeGreaterThanOrEqual(15000);
    expect(found).toHaveLength(1);
  });

  it('gives up after three 429s', async () => {
    (globalThis as any).fetch = jest.fn(async () => res({}, 429));
    const { out } = await run();
    expect(out.ok).toBe(false);
    expect(!out.ok && out.e.message).toBe('Rate limited by Discogs');
    expect((globalThis as any).fetch).toHaveBeenCalledTimes(3);
  });

  it('aborts immediately on a 401', async () => {
    (globalThis as any).fetch = jest.fn(async () => res({}, 401));
    const { out } = await run();
    expect(!out.ok && out.e.message).toBe('Invalid Discogs token');
    expect((globalThis as any).fetch).toHaveBeenCalledTimes(1);
  });
});

describe('requests saved by prefilters', () => {
  it('never fetches masters whose listed owner count is over the limit', async () => {
    const calls = mockApi([{ id: 1, have: 500 }, { id: 2, have: 10 }]);
    await run();
    expect(masterIds(calls)).toEqual([2]);
  });

  it('never fetches "Various - ..." titles', async () => {
    const calls = mockApi([{ id: 1, title: 'Various - Greatest Hits' }, { id: 2 }]);
    await run();
    expect(masterIds(calls)).toEqual([2]);
  });

  it('drops a release credited to Various (artist 194) after fetching it', async () => {
    const calls = mockApi([{ id: 1 }], { 1: release({ artists: [{ id: 194, name: 'Various' }] }) });
    const { found } = await run();
    expect(masterIds(calls)).toEqual([1]);
    expect(found).toHaveLength(0);
  });
});

describe('search control', () => {
  it('stops once maxResults is reached', async () => {
    const calls = mockApi([1, 2, 3, 4, 5].map((id) => ({ id })));
    const { found } = await run({ maxResults: 2 });
    expect(found).toHaveLength(2);
    expect(masterIds(calls)).toEqual([1, 2]);
  });

  it('honors shouldStop and logs it', async () => {
    const calls = mockApi([1, 2, 3, 4, 5].map((id) => ({ id })));
    const { found, logs } = await run({}, (f) => f.length >= 1);
    expect(found).toHaveLength(1);
    expect(logs).toContain('Search stopped.');
    expect(masterIds(calls)).toEqual([1]);
  });

  it('skips a master that errors and keeps going', async () => {
    mockApi([{ id: 1 }, { id: 2 }, { id: 3 }], {}, [2]);
    const { found, logs } = await run();
    expect(found).toHaveLength(2);
    expect(logs.some((l) => l.includes('Skipped master 2: HTTP 500'))).toBe(true);
  });

  it('starts at a random index and wraps to the top of the page', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5); // start = floor(0.5 * 4) = 2
    const calls = mockApi([1, 2, 3, 4].map((id) => ({ id })));
    await run();
    expect(masterIds(calls)).toEqual([3, 4, 1, 2]);
  });
});

describe('release mapping', () => {
  it('falls back to safe defaults for a sparse release', async () => {
    mockApi([{ id: 1 }], { 1: { title: 'Bare', community: { have: 1, rating: { average: 4, count: 9 } } } });
    const { found } = await run();
    expect(found[0]).toMatchObject({
      title: 'Bare', artist: 'Unknown', year: 'N/A', cover: '', label: '', tracklist: [], lowest_price: null,
    });
  });

  it('uses the thumbnail when there are no images, and drops tracklist headings', async () => {
    mockApi([{ id: 1 }], {
      1: release({
        thumb: 't.jpg',
        tracklist: [
          { type_: 'heading', title: 'Side A' },
          { type_: 'track', position: 'A1', title: 'One', duration: '3:00' },
        ],
      }),
    });
    const { found } = await run();
    expect(found[0].cover).toBe('t.jpg');
    expect(found[0].tracklist).toEqual([{ position: 'A1', title: 'One', duration: '3:00' }]);
  });

  it('joins multiple artists with commas', async () => {
    mockApi([{ id: 1 }], { 1: release({ artists: [{ id: 1, name: 'A ' }, { id: 2, name: 'B' }] }) });
    const { found } = await run();
    expect(found[0].artist).toBe('A, B');
  });
});

describe('passesFilters boundaries', () => {
  it.each([
    ['owners just under the limit', { have: 199 }, true],
    ['owners at the limit', { have: 200 }, false],
    ['rating equal to the minimum', { avg_rating: 3.5 }, false],
    ['rating just above the minimum', { avg_rating: 3.51 }, true],
    ['4 ratings', { rating_count: 4 }, false],
    ['5 ratings', { rating_count: 5 }, true],
    ['unofficial release', { format_tags: ['Album', 'Unofficial Release'] }, false],
    ['EP in album mode', { format_tags: ['EP'] }, true],
    ['single in album mode', { format_tags: ['Single'] }, false],
  ] as [string, Partial<Album>, boolean][])('%s', (_name, over, expected) => {
    expect(mod.passesFilters(album(over), opts)).toBe(expected);
  });
});
