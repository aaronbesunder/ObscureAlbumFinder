import { findObscureAlbums, matchesFormat, passesFilters, Album, SearchOptions } from '../discogs';

const opts: SearchOptions = {
  genre: 'Rock', style: 'Prog Rock', format: 'album',
  maxHave: 200, minRating: 3.5, maxResults: 5, token: 'x',
};

const album = (over: Partial<Album> = {}): Album => ({
  title: 'T', artist: 'A', year: 1975, have: 50, want: 10,
  avg_rating: 4.2, rating_count: 20, url: '', cover: '', genres: [], styles: [],
  label: '', country: '', format: 'Vinyl', format_tags: ['Album'],
  released: '', tracklist: [], lowest_price: null, num_for_sale: 0, ...over,
});

describe('matchesFormat', () => {
  it('lets EPs and untagged releases through in album mode', () => {
    expect(matchesFormat(['EP'], 'album')).toBe(true);
    expect(matchesFormat([], 'album')).toBe(true);
  });
  it('rejects singles in album mode and keeps only singles in single mode', () => {
    expect(matchesFormat(['Single'], 'album')).toBe(false);
    expect(matchesFormat(['Album'], 'single')).toBe(false);
    expect(matchesFormat(['Maxi-Single'], 'single')).toBe(true);
  });
});

describe('passesFilters', () => {
  it('accepts a good obscure album', () => expect(passesFilters(album(), opts)).toBe(true));
  it('rejects too many owners', () => expect(passesFilters(album({ have: 200 }), opts)).toBe(false));
  it('rejects low or thin ratings', () => {
    expect(passesFilters(album({ avg_rating: 3.5 }), opts)).toBe(false);
    expect(passesFilters(album({ rating_count: 4 }), opts)).toBe(false);
  });
  it('rejects unofficial releases', () =>
    expect(passesFilters(album({ format_tags: ['Album', 'Unofficial Release'] }), opts)).toBe(false));
});

describe('findObscureAlbums', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const respond = (body: unknown, status = 200) =>
    ({ ok: status < 400, status, json: async () => body } as Response);

  it('returns a matching album from mocked API responses', async () => {
    global.fetch = jest.fn(async (url: any) => {
      const u = String(url);
      if (u.includes('/database/search'))
        return respond({ pagination: { pages: 1 }, results: [{ id: 1, community: { have: 10 } }] });
      if (u.includes('/masters/')) return respond({ main_release: 99 });
      return respond({
        title: 'Good Album', artists: [{ id: 5, name: 'Band' }], year: 1974,
        community: { have: 10, want: 3, rating: { average: 4.5, count: 30 } },
        formats: [{ name: 'Vinyl', descriptions: ['LP', 'Album'] }],
      });
    }) as jest.Mock;

    const found: Album[] = [];
    const p = findObscureAlbums(opts, () => {}, () => false, (a) => found.push(a));
    await jest.runAllTimersAsync();
    const result = await p;

    expect(result.found).toBe(1);
    expect(found[0].title).toBe('Good Album');
  });

  it('throws on an invalid token', async () => {
    global.fetch = jest.fn(async () => respond({}, 401)) as jest.Mock;
    const p = findObscureAlbums(opts, () => {}, () => false, () => {});
    const assertion = expect(p).rejects.toThrow('Invalid Discogs token');
    await jest.runAllTimersAsync();
    await assertion;
  });
});