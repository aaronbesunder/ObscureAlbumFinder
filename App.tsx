import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, Image, Linking, Modal, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SecureStore from 'expo-secure-store';
import { GENRES_STYLES } from './src/data/genres';
import { Album, FormatFilter, findObscureAlbums } from './src/discogs';

const c = {
  ink: '#15192B', paper: '#F3F4F7', card: '#FFFFFF', line: '#E1E4EB',
  muted: '#6B7186', accent: '#3A4BFF', danger: '#C23B3B',
};
const genres = Object.keys(GENRES_STYLES);

// ── Store / streaming links ────────────────────────────────────────────────

// Discogs appends "(2)" etc. to disambiguate artists; strip it for searching
const clean = (str: string) => str.replace(/\s*\(\d+\)/g, '').trim();

type LinkDef = { name: string; url: (q: string) => string };

const LISTEN: LinkDef[] = [
  { name: 'Spotify', url: (q) => `https://open.spotify.com/search/results/${q}` },
  { name: 'Apple Music', url: (q) => `https://music.apple.com/search?term=${q}` },
  { name: 'YouTube Music', url: (q) => `https://music.youtube.com/search?q=${q}` },
  { name: 'Amazon Music', url: (q) => `https://music.amazon.com/search/${q}` },
  { name: 'Bandcamp', url: (q) => `https://bandcamp.com/search?q=${q}` },
  {name: 'Youtube', url: (q) => `https://www.youtube.com/results?search_query=${q}`},
  {name: 'Google', url: (q) => `https://www.google.com/search?q=${q}`},
];

const BUY: LinkDef[] = [
  { name: 'eBay', url: (q) => `https://www.ebay.com/sch/i.html?_nkw=${q}` },
  { name: 'Amazon', url: (q) => `https://www.amazon.com/s?k=${q}` },
];
const REVIEWS: LinkDef[] = [
  { name: 'Rate Your Music', url: (q) => `https://rateyourmusic.com/search?searchterm=${q}&searchtype=l` },
  { name: 'AllMusic', url: (q) => `https://www.allmusic.com/search/all/${q}` },
  { name: 'Metacritic', url: (q) => `https://www.metacritic.com/search/all/${q}/results` },
  {name: 'Album of the Year', url: (q) => `https://www.albumoftheyear.org/search/?q=${q}`},
];

// ── Small components (module level so they never remount on re-render) ─────

const Field = ({ label, value, set, keyboard, disabled }: any) => (
  <View style={s.numField}>
    <Text style={s.label}>{label}</Text>
    <TextInput style={s.input} value={value} onChangeText={set}
      keyboardType={keyboard} editable={!disabled} selectTextOnFocus />
  </View>
);

const Select = ({ label, value, onPress, disabled }: any) => (
  <Pressable style={s.select} onPress={onPress} disabled={disabled}>
    <Text style={s.label}>{label}</Text>
    <Text style={s.selectValue} numberOfLines={1}>{value}  ▾</Text>
  </Pressable>
);

const FORMATS: { key: FormatFilter; label: string }[] = [
  { key: 'album', label: 'Albums & EPs' },
  { key: 'single', label: 'Singles' },
  { key: 'any', label: 'Both' },
];

const Segmented = ({ value, onChange, disabled }: { value: FormatFilter; onChange: (v: FormatFilter) => void; disabled?: boolean }) => (
  <View style={s.segWrap}>
    <Text style={s.label}>Format</Text>
    <View style={s.seg}>
      {FORMATS.map((f) => (
        <Pressable key={f.key} disabled={disabled} onPress={() => onChange(f.key)}
          style={[s.segBtn, value === f.key && s.segOn]}>
          <Text style={[s.segText, value === f.key && s.segTextOn]}>{f.label}</Text>
        </Pressable>
      ))}
    </View>
  </View>
);

const Row = ({ label, value }: { label: string; value?: string }) =>
  value ? (
    <View style={s.detailRow}>
      <Text style={s.detailLabel}>{label}</Text>
      <Text style={s.detailValue}>{value}</Text>
    </View>
  ) : null;

const Stat = ({ value, label, accent }: { value: string; label: string; accent?: boolean }) => (
  <View style={s.stat}>
    <Text style={[s.statNum, accent && { color: c.accent }]}>{value}</Text>
    <Text style={s.ownersLabel}>{label}</Text>
  </View>
);

function LinkGroup({ title, links, album }: { title: string; links: LinkDef[]; album: Album }) {
  const q = encodeURIComponent(`${clean(album.artist)} ${album.title}`);
  return (
    <>
      <Text style={[s.section, { marginTop: 24, marginBottom: 8 }]}>{title}</Text>
      <View style={s.chips}>
        {links.map((l) => (
          <Pressable key={l.name} style={s.chip}
            onPress={() => Linking.openURL(l.url(q)).catch(() => {})}>
            <Text style={s.chipText}>{l.name}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

function AlbumDetail({ album, onClose }: { album: Album; onClose: () => void }) {
  const [coverFailed, setCoverFailed] = useState(false);
  return (
    <SafeAreaView style={s.screen}>
      <View style={s.topRow}>
        <Pressable onPress={onClose}><Text style={s.link}>Close</Text></Pressable>
        <Pressable onPress={() => album.url && Linking.openURL(album.url)}>
          <Text style={s.link}>Open on Discogs</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
        {album.cover && !coverFailed ? (
          <Image source={{ uri: album.cover }} style={s.cover} onError={() => setCoverFailed(true)} />
        ) : (
          <View style={s.cover} />
        )}
        <Text style={s.artist}>{album.artist}</Text>
        <Text style={s.detailTitle}>{album.title}</Text>

        <View style={s.stats}>
          <Stat value={String(album.have)} label="owners" accent />
          <Stat value={String(album.want)} label="want it" />
          <Stat value={album.avg_rating.toFixed(2)} label={`${album.rating_count} ratings`} />
        </View>

        <View style={s.card}>
          <Row label="Released" value={album.released || String(album.year)} />
          <Row label="Label" value={album.label} />
          <Row label="Format" value={album.format} />
          <Row label="Country" value={album.country} />
          <Row label="Genre" value={album.genres.join(', ')} />
          <Row label="Style" value={album.styles.join(', ')} />
          <Row
            label="Lowest listing"
            value={album.lowest_price != null ? `${album.lowest_price.toFixed(2)} (${album.num_for_sale} for sale)` : ''}
          />
        </View>

        <LinkGroup title="Listen" links={LISTEN} album={album} />
        <LinkGroup title="Buy" links={BUY} album={album} />
        <LinkGroup title="Reviews" links={REVIEWS} album={album} />

        {album.tracklist.length > 0 && (
          <>
            <Text style={[s.section, { marginTop: 24, marginBottom: 8 }]}>Tracklist</Text>
            <View style={s.card}>
              {album.tracklist.map((t, i) => (
                <View key={i} style={s.trackRow}>
                  <Text style={s.trackPos}>{t.position}</Text>
                  <Text style={s.trackTitle}>{t.title}</Text>
                  <Text style={s.trackDur}>{t.duration}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ── App ────────────────────────────────────────────────────────────────────

export default function App() {
  const [genre, setGenre] = useState('Rock');
  const [style, setStyle] = useState('Prog Rock');
  const [format, setFormat] = useState<FormatFilter>('album');
  const [maxHave, setMaxHave] = useState('5000');
  const [minRating, setMinRating] = useState('2.0');
  const [maxResults, setMaxResults] = useState('10');
  const [token, setToken] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenOpen, setTokenOpen] = useState(false);
  const [picker, setPicker] = useState<'genre' | 'style' | null>(null);
  const [results, setResults] = useState<Album[]>([]);
  const [selected, setSelected] = useState<Album | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const stopRef = useRef(false);

  useEffect(() => {
    SecureStore.getItemAsync('discogs_token').then((t) => t && setToken(t));
  }, []);

  const saveToken = async () => {
    const t = tokenDraft.trim();
    await SecureStore.setItemAsync('discogs_token', t);
    setToken(t);
    setTokenOpen(false);
  };

  const start = async () => {
    if (!token) return setTokenOpen(true);
    const h = parseInt(maxHave, 10), r = parseFloat(minRating), n = parseInt(maxResults, 10);
    if ([h, r, n].some(Number.isNaN)) return setError('Max owners and results must be whole numbers. Min rating must be a number.');
    setError('');
    stopRef.current = false;
    setResults([]);
    setRunning(true);
    setStatus('Starting…');
    try {
      const { checked, found } = await findObscureAlbums(
        { genre, style, format, maxHave: h, minRating: r, maxResults: n, token },
        setStatus, () => stopRef.current, (a) => setResults((prev) => [...prev, a])
      );
      setStatus(`Checked ${checked} albums, found ${found}.`);
    } catch (e: any) {
      setError(e.message);
      setStatus('');
    } finally {
      setRunning(false);
    }
  };

  const header = (
    <View>
      <View style={s.topRow}>
        <Text style={s.title}>Obscure Album Finder</Text>
        <Pressable onPress={() => { setTokenDraft(token); setTokenOpen(true); }}>
          <Text style={s.link}>{token ? 'Token' : 'Add token'}</Text>
        </Pressable>
      </View>
      <View style={s.card}>
        <Select label="Genre" value={genre} onPress={() => setPicker('genre')} disabled={running} />
        <Select label="Style" value={style} onPress={() => setPicker('style')} disabled={running} />
        <Segmented value={format} onChange={setFormat} disabled={running} />
        <View style={s.row}>
          <Field label="Max owners" value={maxHave} set={setMaxHave} keyboard="number-pad" disabled={running} />
          <Field label="Min rating" value={minRating} set={setMinRating} keyboard="decimal-pad" disabled={running} />
          <Field label="Results" value={maxResults} set={setMaxResults} keyboard="number-pad" disabled={running} />
        </View>
        {running ? (
          <Pressable style={[s.btn, s.btnQuiet]} onPress={() => { stopRef.current = true; setStatus('Stopping…'); }}>
            <Text style={[s.btnText, { color: c.ink }]}>Stop</Text>
          </Pressable>
        ) : (
          <Pressable style={s.btn} onPress={start}>
            <Text style={s.btnText}>Search</Text>
          </Pressable>
        )}
        {Boolean(error) && <Text style={s.error}>{error}</Text>}
        {Boolean(status) && (
          <View style={s.statusRow}>
            {running && <ActivityIndicator size="small" color={c.accent} />}
            <Text style={s.status}>{status}</Text>
          </View>
        )}
      </View>
      {results.length > 0 && (
        <View style={s.resultsHead}>
          <Text style={s.section}>{results.length} found</Text>
        </View>
      )}
    </View>
  );

  const renderAlbum = ({ item }: { item: Album }) => (
    <Pressable style={s.album} onPress={() => setSelected(item)}>
      <View style={s.albumText}>
        <Text style={s.artist} numberOfLines={1}>{item.artist}</Text>
        <Text style={s.albumTitle} numberOfLines={2}>{item.title}</Text>
        <Text style={s.meta}>{item.year}   ★ {item.avg_rating.toFixed(2)} ({item.rating_count})  </Text>
        <Text style={s.meta}>{item.have} {item.have === 1 ? 'owner' : 'owners'}</Text>
      </View>
      <View style={s.meta}>
      <Image source={{ uri: item.cover }} style={{ width: 64, height: 64, borderRadius: 8, backgroundColor: c.line }} />
      </View>
    </Pressable>
  );

  const options = picker === 'genre' ? genres : GENRES_STYLES[genre];

  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.screen}>
        <StatusBar style="dark" />
        <FlatList
          data={results}
          keyExtractor={(a, i) => a.url || String(i)}
          renderItem={renderAlbum}
          ListHeaderComponent={header}
          ListEmptyComponent={!running && !status ? (
            <Text style={s.empty}>Pick a genre and style, then search. Albums with few owners and strong ratings show up here.</Text>
          ) : null}
          contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        />

        <Modal visible={Boolean(selected)} animationType="slide" onRequestClose={() => setSelected(null)}>
          {selected && <AlbumDetail album={selected} onClose={() => setSelected(null)} />}
        </Modal>

        <Modal visible={Boolean(picker)} animationType="slide" onRequestClose={() => setPicker(null)}>
          <SafeAreaView style={s.screen}>
            <View style={s.topRow}>
              <Text style={s.title}>{picker === 'genre' ? 'Genre' : 'Style'}</Text>
              <Pressable onPress={() => setPicker(null)}><Text style={s.link}>Close</Text></Pressable>
            </View>
            <FlatList
              data={options}
              keyExtractor={(o) => o}
              renderItem={({ item }) => {
                const isSelected = item === (picker === 'genre' ? genre : style);
                return (
                  <Pressable style={s.option} onPress={() => {
                    if (picker === 'genre') { setGenre(item); setStyle(GENRES_STYLES[item][0] ?? ''); }
                    else setStyle(item);
                    setPicker(null);
                  }}>
                    <Text style={[s.optionText, isSelected && { color: c.accent, fontWeight: '700' }]}>{item}</Text>
                  </Pressable>
                );
              }}
            />
          </SafeAreaView>
        </Modal>

        <Modal visible={tokenOpen} transparent animationType="fade" onRequestClose={() => setTokenOpen(false)}>
          <View style={s.scrim}>
            <View style={s.sheet}>
              <Text style={s.title}>Discogs token</Text>
              <Text style={s.help}>Create a personal access token at discogs.com/settings/developers. It's stored encrypted on this device.</Text>
              <TextInput style={[s.input, { marginTop: 12 }]} value={tokenDraft} onChangeText={setTokenDraft}
                placeholder="Paste token" autoCapitalize="none" autoCorrect={false} secureTextEntry />
              <View style={[s.row, { marginTop: 16, justifyContent: 'flex-end', gap: 20 }]}>
                <Pressable onPress={() => setTokenOpen(false)}><Text style={s.link}>Cancel</Text></Pressable>
                <Pressable onPress={saveToken}><Text style={[s.link, { fontWeight: '700' }]}>Save token</Text></Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.paper },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4, paddingVertical: 12 },
  title: { fontSize: 24, fontWeight: '800', color: c.ink, letterSpacing: -0.5 },
  link: { fontSize: 15, color: c.accent, fontWeight: '600' },
  card: { backgroundColor: c.card, borderRadius: 16, padding: 16, gap: 14, borderWidth: 1, borderColor: c.line },
  select: { borderBottomWidth: 1, borderBottomColor: c.line, paddingBottom: 10, gap: 2 },
  selectValue: { fontSize: 17, color: c.ink, fontWeight: '600' },
  label: { fontSize: 13, color: c.muted },
  row: { flexDirection: 'row', gap: 12 },
  numField: { flex: 1, gap: 4 },
  input: { backgroundColor: c.paper, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: c.ink },
  btn: { backgroundColor: c.accent, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  btnQuiet: { backgroundColor: c.paper },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  error: { color: c.danger, fontSize: 14 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  status: { color: c.muted, fontSize: 14, flexShrink: 1 },
  resultsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4, paddingTop: 24, paddingBottom: 8 },
  section: { fontSize: 17, fontWeight: '700', color: c.ink },
  album: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: c.line },
  albumText: { flex: 1, gap: 2, paddingRight: 12 },
  artist: { fontSize: 13, color: c.muted },
  albumTitle: { fontSize: 17, fontWeight: '700', color: c.ink },
  meta: { fontSize: 13, color: c.muted, marginTop: 4 },
  ownersNum: { fontSize: 13, fontWeight: '800', color: c.muted, letterSpacing: -1 },
  ownersLabel: { fontSize: 12, color: c.muted },
  empty: { color: c.muted, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 40, paddingHorizontal: 24 },
  option: { paddingVertical: 14, paddingHorizontal: 20, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  optionText: { fontSize: 17, color: c.ink },
  scrim: { flex: 1, backgroundColor: 'rgba(21,25,43,0.5)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: c.card, borderRadius: 16, padding: 20 },
  help: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 6 },
  // album detail
  cover: { width: '100%', aspectRatio: 1, borderRadius: 14, backgroundColor: c.line, marginBottom: 16 },
  detailTitle: { fontSize: 26, fontWeight: '800', color: c.ink, letterSpacing: -0.5, marginTop: 2 },
  stats: { flexDirection: 'row', gap: 10, marginVertical: 16 },
  stat: { flex: 1, backgroundColor: c.card, borderRadius: 12, borderWidth: 1, borderColor: c.line, paddingVertical: 12, alignItems: 'center' },
  statNum: { fontSize: 22, fontWeight: '800', color: c.ink },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 16 },
  detailLabel: { fontSize: 14, color: c.muted },
  detailValue: { fontSize: 14, color: c.ink, fontWeight: '600', flex: 1, textAlign: 'right' },
  trackRow: { flexDirection: 'row', gap: 10 },
  trackPos: { width: 32, fontSize: 14, color: c.muted },
  trackTitle: { flex: 1, fontSize: 14, color: c.ink },
  trackDur: { fontSize: 14, color: c.muted },
  // store / streaming links
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999, backgroundColor: c.card, borderWidth: 1, borderColor: c.line },
  chipText: { fontSize: 14, fontWeight: '600', color: c.ink },
  // format filter
  segWrap: { gap: 6 },
  seg: { flexDirection: 'row', backgroundColor: c.paper, borderRadius: 10, padding: 3 },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  segOn: { backgroundColor: c.card, borderWidth: 1, borderColor: c.line },
  segText: { fontSize: 14, fontWeight: '600', color: c.muted },
  segTextOn: { color: c.ink },
});
