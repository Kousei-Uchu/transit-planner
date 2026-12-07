import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MODE_STYLE, geocode, searchGroups, type PlaceGroup, type PlaceHit } from '@transit/app-core';
import { useTheme } from './theme';

interface Props { label: string; groups: PlaceGroup[]; value: PlaceHit | null; onChange: (hit: PlaceHit | null) => void }

/** Stop and station search runs on the phone. Addresses and landmarks go to OpenStreetMap's Nominatim, only when asked. */
export function PlaceField({ label, groups, value, onChange }: Props) {
  const t = useTheme();
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [remote, setRemote] = useState<{ query: string; hits: PlaceHit[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const abort = useRef<AbortController | undefined>(undefined);
  const deferred = useDeferredValue(text);
  const local = useMemo(() => (focused && !value ? searchGroups(groups, deferred, 6) : []), [groups, deferred, focused, value]);
  const query = text.trim();
  const remoteHits = remote && remote.query === query ? remote.hits : [];

  const lookup = async (): Promise<void> => {
    if (query.length < 3) return;
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(true);
    setNote('');
    try {
      const hits = await geocode(query, abort.current.signal);
      setRemote({ query, hits });
      if (hits.length === 0) setNote('No address or place found in Greater Sydney.');
    } catch (error) {
      if ((error as Error).name !== 'AbortError') setNote((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (hit: PlaceHit): void => { onChange(hit); setFocused(false); };
  const rows = [...local, ...remoteHits];

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: t.muted }]}>{label}</Text>
      <TextInput
        style={[styles.input, { color: t.fg, backgroundColor: t.card, borderColor: focused ? t.accent : t.line }]}
        value={value ? value.name : text}
        placeholder="Station, stop, address or place"
        placeholderTextColor={t.muted}
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        onFocus={() => { setFocused(true); if (value) { onChange(null); setText(''); setRemote(null); } }}
        onChangeText={(v) => { setText(v); setNote(''); }}
        onSubmitEditing={() => void lookup()}
        onBlur={() => setTimeout(() => setFocused(false), 200)}
      />
      {focused && query.length > 0 && !value && (
        <View style={[styles.list, { borderColor: t.line, backgroundColor: t.bg }]}>
          {rows.map((hit) => (
            <Pressable key={`${hit.name}${hit.lat}${hit.lon}`} style={styles.row} onPress={() => choose(hit)}>
              <Text style={{ color: t.fg }} numberOfLines={1}>{hit.name}</Text>
              <Text style={{ color: t.muted, fontSize: 12 }}>{hit.modes.length > 0 ? hit.modes.map((m) => MODE_STYLE[m].label).join(', ') : 'Address or place'}</Text>
            </Pressable>
          ))}
          {query.length >= 3 && (
            <Pressable style={styles.row} onPress={() => void lookup()} disabled={busy}>
              <Text style={{ color: t.accent }}>{busy ? 'Searching…' : `Search addresses and places for “${query}”`}</Text>
              <Text style={{ color: t.muted, fontSize: 12 }}>Sends the text to OpenStreetMap</Text>
            </Pressable>
          )}
          {note ? <Text style={{ color: t.muted, padding: 10, fontSize: 13 }}>{note}</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 10 },
  label: { fontSize: 12, marginBottom: 2 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16 },
  list: { borderWidth: 1, borderRadius: 10, marginTop: 4, overflow: 'hidden' },
  row: { paddingHorizontal: 12, paddingVertical: 10, gap: 1 },
});
