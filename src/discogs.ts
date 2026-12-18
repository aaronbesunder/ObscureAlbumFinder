const BASE = 'https://api.discogs.com';
const MIN_GAP_MS = 1050; // just over 1 request/sec = under 60/min

export type Track = { position: string; title: string; duration: string };

export type FormatFilter = 'album' | 'single' | 'any';

export type Album = {
  title: string;
  artist: string;
  year: number | string;
  have: number;
  want: number;
  avg_rating: number;
  rating_count: number;
  url: string;
  cover: string;
  genres: string[];
  styles: string[];
  label: string;
  country: string;
  format: string;
  format_tags: string[];
  released: string;
  tracklist: Track[];
  lowest_price: number | null;
  num_for_sale: number;
};

export type SearchOptions = {
  genre: string;
  style: string;
  format: FormatFilter;
  maxHave: number;
  minRating: number;
  maxResults: number;
  token: string;
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// Spaces request *starts* apart, so network latency overlaps with the wait
let nextSlot = 0;
async function throttle() {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > now) await sleep(slot - now);
}

async function get(path: string, token: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await throttle();
    const res = await fetch(BASE + path, {
      headers: {
        Authorization: `Discogs token=${token}`,
        'User-Agent': 'ObscureAlbumFinder/1.0',
      },
    });
    if (res.status === 429) {
      await sleep(15000); // rate limited: wait, then retry
      continue;
    }
    if (res.status === 401) throw new Error('Invalid Discogs token');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('Rate limited by Discogs');
}

async function getMainRelease(masterId: number, token: string): Promise<Album | null> {
  const master = await get(`/masters/${masterId}`, token);
  if (!master.main_release) return null;

  const r = await get(`/releases/${master.main_release}`, token);

  // Skip various-artists compilations (Discogs credits them to artist id 194, "Various")
  const isVarious = (r.artists ?? []).some(
    (a: any) => a.id === 194 || /^various/i.test((a.name ?? '').trim())
  );
  if (isVarious) return null;

  const community = r.community ?? {};
  const rating = community.rating ?? {};
  const artist =
    (r.artists ?? []).map((a: any) => (a.name ?? '').trim()).join(', ') || 'Unknown';

  return {
    title: r.title ?? 'Unknown',
    artist,
    year: r.year || 'N/A',
    have: community.have ?? 0,
    want: community.want ?? 0,
    avg_rating: rating.average ?? 0,
    rating_count: rating.count ?? 0,
    url: r.uri ?? '',
    cover: r.images?.[0]?.uri ?? r.thumb ?? '',
    genres: r.genres ?? [],
    styles: r.styles ?? [],
    label: (r.labels ?? []).map((l: any) => l.name).filter(Boolean).join(', '),
    country: r.country ?? '',
    format: (r.formats ?? []).map((f: any) => f.name).join(', '),
    format_tags: (r.formats ?? []).flatMap((f: any) => f.descriptions ?? []),
    released: r.released_formatted ?? r.released ?? '',
    tracklist: (r.tracklist ?? [])
      .filter((t: any) => t.type_ === 'track') // skips section headings
      .map((t: any) => ({
        position: t.position ?? '',
        title: t.title ?? '',
        duration: t.duration ?? '',
      })),
    lowest_price: r.lowest_price ?? null,
    num_for_sale: r.num_for_sale ?? 0,
  };
}

export function matchesFormat(tags: string[], want: FormatFilter): boolean {
  if (want === 'any') return true;
  const isSingle = tags.some((t) => t === 'Single' || t === 'Maxi-Single');
  return want === 'single' ? isSingle : !isSingle;
}

// Pure filter rules, kept separate from the loop so each one is easy to unit test
export function passesFilters(a: Album, o: SearchOptions): boolean {
  if (a.rating_count < 5) return false;
  if (a.avg_rating <= o.minRating) return false;
  if (a.have >= o.maxHave) return false;
  if (!matchesFormat(a.format_tags, o.format)) return false;
  if (a.format_tags.some((t) => /unofficial|bootleg/i.test(t))) return false;
  return true;
}

export async function findObscureAlbums(
  o: SearchOptions,
  log: (msg: string) => void,
  shouldStop: () => boolean,
  onFound: (a: Album) => void
): Promise<{ checked: number; found: number }> {
  const q = (page: number) =>
    `/database/search?type=master&per_page=100&page=${page}` +
    `&genre=${encodeURIComponent(o.genre)}&style=${encodeURIComponent(o.style)}`;

  let data = await get(q(1), o.token);

  const totalPages = Math.min(data.pagination?.pages ?? 1, 100);
  const page = 1 + Math.floor(Math.random() * totalPages);
  log(`Sampling page ${page} of ${totalPages}…`);
  if (page !== 1) data = await get(q(page), o.token);

  // Random starting index, wrapping around to the beginning of the page
  const listed: any[] = data.results ?? [];
  const start = Math.floor(Math.random() * listed.length);
  const masters = [...listed.slice(start), ...listed.slice(0, start)];
  let checked = 0;
  let found = 0;

  for (let i = 0; i < masters.length; i++) {
    const m = masters[i];
    if (shouldStop()) {
      log('Search stopped.');
      break;
    }
    checked++;

    // Prefilter: search results include owner counts, so skip without any extra requests
    const listedHave = m.community?.have;
    if (typeof listedHave === 'number' && listedHave >= o.maxHave) continue;
    if (/^various\s+-\s/i.test(m.title ?? '')) continue;

    try {
      log(`Checking ${i + 1} of ${masters.length}…`);
      const a = await getMainRelease(m.id, o.token);
      if (!a) continue;
      if (!passesFilters(a, o)) continue;

      found++;
      onFound(a);
      if (found >= o.maxResults) break;
    } catch (e: any) {
      if (e.message === 'Invalid Discogs token') throw e;
      log(`Skipped master ${m.id}: ${e.message}`);
    }
  }
  return { checked, found };
}
