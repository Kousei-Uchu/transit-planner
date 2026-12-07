import DateTimePicker from '@react-native-community/datetimepicker';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { Journey } from '@transit/engine';
import { applyLiveToAll, fetchLive, journeyLiveNote, journeyLiveSeverity, type LiveResponse } from '@transit/realtime';
import { MODE_STYLE, routeColor, textOn, formatClock, formatDuration, sydneyNow, type PlaceHit } from '@transit/app-core';
import { JourneyScreen } from './JourneyScreen';
import { PlaceField } from './PlaceField';
import { useTheme } from './theme';
import { useTransit } from './useTransit';

/** Address of the live-delay proxy (apps/proxy). Set EXPO_PUBLIC_LIVE_URL, for example https://your-proxy.vercel.app/api/delays. Unset means scheduled times only. */
const LIVE_URL = process.env.EXPO_PUBLIC_LIVE_URL;
const LIVE_REFRESH_MS = 30_000;

const SEVERITY_COLOR: Record<string, string> = { info: '#047857', warn: '#b45309', bad: '#b91c1c' };

const pad = (n: number): string => String(n).padStart(2, '0');
/** Wall-clock time as picked is treated as Sydney time, wherever the phone is. */
function initialWhen(): Date {
  const { date, time } = sydneyNow();
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  return new Date(y, m - 1, d, hh, mm);
}

function Planner() {
  const t = useTheme();
  const transit = useTransit();
  const [from, setFrom] = useState<PlaceHit | null>(null);
  const [to, setTo] = useState<PlaceHit | null>(null);
  const [when, setWhen] = useState(initialWhen);
  const [planned, setPlanned] = useState<{ journeys: Journey[]; date: string }>({ journeys: [], date: '' });
  const [live, setLive] = useState<LiveResponse | null>(null);
  const [openedIndex, setOpenedIndex] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');

  // Live data: ask the proxy about the trips in these journeys now, then every 30 s. Failures keep the timetable times.
  useEffect(() => {
    setLive(null);
    if (!LIVE_URL || planned.journeys.length === 0) return;
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const response = await fetchLive(LIVE_URL, planned.journeys, planned.date);
        if (!cancelled) setLive(response);
      } catch {
        /* keep scheduled times */
      }
    };
    void load();
    const timer = setInterval(() => void load(), LIVE_REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [planned]);

  const journeys = useMemo(() => applyLiveToAll(planned.journeys, live, planned.date), [planned, live]);

  const search = (): void => {
    if (!from || !to) return;
    setBusy(true);
    setInfo('');
    // Planning runs on the JS thread; let the spinner paint first.
    setTimeout(() => {
      try {
        const date = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
        const { journeys: found, ms } = transit.plan({
          origin: { ...from },
          destination: { ...to },
          date,
          departAt: when.getHours() * 3600 + when.getMinutes() * 60,
        });
        setPlanned({ journeys: found, date });
        setInfo(found.length === 0 ? `No journeys found (${ms} ms).` : `${found.length} option${found.length === 1 ? '' : 's'} in ${ms} ms.${LIVE_URL ? '' : ' Scheduled times only (live data not set up).'}`);
      } catch (error) {
        setInfo(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    }, 30);
  };

  // The screen's map gets the planned journey (stable until the next search) and its text gets the live copy, so a live refresh does not refit the map or refetch walking paths.
  const opened = openedIndex === null ? undefined : planned.journeys[openedIndex];
  const openedLive = openedIndex === null ? undefined : journeys[openedIndex];
  if (opened && openedLive) return <JourneyScreen journey={opened} liveJourney={openedLive} shapes={transit.shapes} liveConfigured={Boolean(LIVE_URL)} onBack={() => setOpenedIndex(null)} />;

  const ready = transit.status === 'ready' && from !== null && to !== null && !busy;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: t.accent }]}>Sydney Transit Planner</Text>
        {transit.status === 'loading' && <ActivityIndicator style={{ marginVertical: 12 }} />}
        {transit.status === 'error' && <Text style={{ color: t.error, marginBottom: 10 }}>{transit.message}</Text>}
        <PlaceField label="From" groups={transit.groups} value={from} onChange={setFrom} />
        <PlaceField label="To" groups={transit.groups} value={to} onChange={setTo} />
        <View style={styles.whenRow}>
          <Text style={{ color: t.muted }}>Leave at</Text>
          <DateTimePicker value={when} mode="datetime" display="compact" onChange={(_, d) => d && setWhen(d)} />
        </View>
        <Pressable onPress={search} disabled={!ready} style={[styles.go, { backgroundColor: t.accent, opacity: ready ? 1 : 0.4 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.goText}>Find journeys</Text>}
        </Pressable>
        {info ? <Text style={{ color: t.muted, fontSize: 12, marginVertical: 8 }}>{info}</Text> : null}
        {journeys.map((j, i) => (
          <Pressable key={i} onPress={() => setOpenedIndex(i)} style={[styles.card, { backgroundColor: t.card, borderColor: t.line }]}>
            <Text style={{ color: t.fg, fontSize: 17, fontWeight: '700' }}>{formatClock(j.departSec)} → {formatClock(j.live && j.live.coverage !== 'none' ? j.live.arriveSec : j.arriveSec)}</Text>
            {journeyLiveNote(j) ? <Text style={{ color: SEVERITY_COLOR[journeyLiveSeverity(j)] ?? t.muted, fontSize: 13 }}>{journeyLiveNote(j)}</Text> : null}
            <Text style={{ color: t.muted }}>{formatDuration(j.durationSec)} · {j.transfers} change{j.transfers === 1 ? '' : 's'}</Text>
            <View style={styles.chips}>
              {j.legs.map((leg, k) => (
                <View key={k} style={[styles.chip, { backgroundColor: leg.kind === 'walk' ? '#4b5563' : routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId }) }]}>
                  <Text style={[styles.chipText, leg.kind === 'transit' ? { color: textOn(routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId })) } : null]}>{leg.kind === 'walk' ? 'Walk' : leg.routeShortName || MODE_STYLE[leg.mode].label}</Text>
                </View>
              ))}
            </View>
          </Pressable>
        ))}
        <Text style={{ color: t.muted, fontSize: 11, marginTop: 14 }}>{transit.message}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <Planner />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '700', marginBottom: 12 },
  whenRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  go: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  goText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6 },
  chip: { borderRadius: 4, paddingHorizontal: 6, paddingVertical: 1 },
  chipText: { color: '#fff', fontSize: 12 },
});
