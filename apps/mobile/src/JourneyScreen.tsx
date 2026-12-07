import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Circle, Marker, Polyline } from 'react-native-maps';
import { SafeAreaView } from 'react-native-safe-area-context';
import { decodePolyline, sliceShape, type Journey, type LatLon, type Leg } from '@transit/engine';
import { journeyLiveNote, journeyLiveSeverity, legLiveNote } from '@transit/realtime';
import { MODE_STYLE, routeColor, fetchWalk, formatClock, formatDuration, formatRange, walkKey } from '@transit/app-core';
import { useTheme } from './theme';

interface Props { journey: Journey; liveJourney: Journey; shapes: Record<string, string> | null; liveConfigured: boolean; onBack: () => void }

const SEVERITY_COLOR: Record<string, string> = { info: '#047857', warn: '#b45309', bad: '#b91c1c' };

const toCoord = (p: LatLon): { latitude: number; longitude: number } => ({ latitude: p.lat, longitude: p.lon });

export function JourneyScreen({ journey, liveJourney, shapes, liveConfigured, onBack }: Props) {
  const t = useTheme();
  const map = useRef<MapView>(null);
  const [walks, setWalks] = useState<Map<string, LatLon[]>>(new Map());

  useEffect(() => {
    const abort = new AbortController();
    for (const leg of journey.legs) {
      if (leg.kind !== 'walk') continue;
      const key = walkKey(leg.from, leg.to);
      void fetchWalk(leg.from, leg.to, abort.signal).then((path) => {
        if (path) setWalks((prev) => (prev.has(key) ? prev : new Map(prev).set(key, path)));
      });
    }
    return () => abort.abort();
  }, [journey]);

  /** The real route shape or walking path when we have one, else a line between stops. */
  const legPath = (leg: Leg): LatLon[] => {
    if (leg.kind === 'walk') return walks.get(walkKey(leg.from, leg.to)) ?? [leg.from, leg.to];
    const shape = shapes?.[String(leg.patternIndex)];
    return (shape ? sliceShape(decodePolyline(shape), leg.from, leg.to) : undefined) ?? leg.stops;
  };
  const paths = useMemo(() => journey.legs.map(legPath), [journey, walks, shapes]); // eslint-disable-line react-hooks/exhaustive-deps
  const everything = useMemo(() => journey.legs.flatMap((leg) => (leg.kind === 'walk' ? [leg.from, leg.to] : leg.stops)), [journey]);

  const fit = (): void => map.current?.fitToCoordinates(everything.map(toCoord), { edgePadding: { top: 60, right: 40, bottom: 40, left: 40 }, animated: true });

  const keyStops: { p: Leg['from']; color: string }[] = [];
  journey.legs.forEach((leg) => {
    if (leg.kind !== 'transit') return;
    const color = routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId });
    if (!keyStops.some((k) => k.p.name === leg.from.name)) keyStops.push({ p: leg.from, color });
    if (!keyStops.some((k) => k.p.name === leg.to.name)) keyStops.push({ p: leg.to, color });
  });

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <MapView ref={map} style={styles.map} onMapReady={() => setTimeout(fit, 100)} initialRegion={{ latitude: -33.8688, longitude: 151.2093, latitudeDelta: 0.3, longitudeDelta: 0.3 }}>
        {journey.legs.map((leg, i) => {
          const walk = leg.kind === 'walk';
          const color = leg.kind === 'transit' ? routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId }) : '#374151';
          return (
            <View key={i}>
              {!walk && <Polyline coordinates={(paths[i] ?? []).map(toCoord)} strokeColor="#111827" strokeWidth={9} lineCap="round" lineJoin="round" />}
              <Polyline coordinates={(paths[i] ?? []).map(toCoord)} strokeColor={color} strokeWidth={walk ? 4 : 6} lineDashPattern={walk ? [2, 8] : undefined} lineCap={walk ? 'butt' : 'round'} lineJoin="round" />
            </View>
          );
        })}
        {journey.legs.flatMap((leg, i) =>
          leg.kind === 'transit'
            ? leg.stops.slice(1, -1).map((p, k) => (
                <Circle key={`s${i}-${k}`} center={toCoord(p)} radius={35} strokeWidth={2} strokeColor={routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId })} fillColor="#ffffff" />
              ))
            : [],
        )}
        {keyStops.map(({ p, color }) => (
          <Marker key={`${p.name}${p.lat}`} coordinate={toCoord(p)} anchor={{ x: 0.08, y: 0.5 }} tracksViewChanges={false}>
            <View style={styles.keyRow}>
              <View style={[styles.keyDot, { borderColor: '#111827', backgroundColor: color }]} />
              <Text style={styles.keyLabel}>{p.name}</Text>
            </View>
          </Marker>
        ))}
      </MapView>
      <SafeAreaView edges={['top']} style={styles.top} pointerEvents="box-none">
        <Pressable onPress={onBack} style={[styles.back, { backgroundColor: t.bg, borderColor: t.line }]}><Text style={{ color: t.accent, fontSize: 16 }}>‹ Back</Text></Pressable>
      </SafeAreaView>
      <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: t.bg, borderColor: t.line }]}>
        <ScrollView contentContainerStyle={{ padding: 14 }}>
          <Text style={{ color: t.fg, fontSize: 18, fontWeight: '700' }}>{formatClock(liveJourney.departSec)} → {formatClock(liveJourney.live && liveJourney.live.coverage !== 'none' ? liveJourney.live.arriveSec : liveJourney.arriveSec)}</Text>
          <Text style={{ color: t.muted, marginBottom: 4 }}>{formatDuration(liveJourney.durationSec)} · {liveJourney.transfers} change{liveJourney.transfers === 1 ? '' : 's'}</Text>
          {journeyLiveNote(liveJourney) ? <Text style={{ color: SEVERITY_COLOR[journeyLiveSeverity(liveJourney)] ?? t.muted, fontWeight: '600', marginBottom: 6 }}>{journeyLiveNote(liveJourney)}</Text> : <View style={{ height: 4 }} />}
          {liveJourney.legs.map((leg, i) => {
            const note = leg.kind === 'transit' ? legLiveNote(leg) : undefined;
            const check = liveJourney.live?.connections.find((c) => c.legIndex === i);
            return (
              <View key={i}>
                <View style={styles.leg}>
                  <View style={[styles.legBar, { backgroundColor: leg.kind === 'walk' ? '#6b7280' : routeColor({ mode: leg.mode, shortName: leg.routeShortName, id: leg.routeId }) }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.fg, fontWeight: '600' }}>
                      {formatClock(leg.kind === 'transit' && leg.live && !leg.live.cancelled ? leg.live.departSec : leg.departSec)}  {leg.kind === 'walk' ? 'Walk' : `${MODE_STYLE[leg.mode].label} ${leg.routeShortName}`}
                      {leg.kind === 'transit' && leg.live && !leg.live.cancelled && leg.live.departDelaySec !== 0 ? `  (timetable ${formatClock(leg.departSec)})` : ''}
                    </Text>
                    <Text style={{ color: t.muted }}>
                      {leg.kind === 'walk'
                        ? `${formatRange(leg.estimate.optimisticSec, leg.estimate.conservativeSec)} (${Math.round(leg.distanceM)} m) to ${leg.to.name}`
                        : `${leg.from.name} → ${leg.to.name}, ${leg.stops.length - 1} stops`}
                    </Text>
                    {note ? <Text style={{ color: leg.kind === 'transit' && leg.live?.cancelled ? SEVERITY_COLOR.bad : t.accent, fontSize: 13 }}>{note}</Text> : null}
                  </View>
                </View>
                {check && check.level !== 'ok' ? (
                  <Text style={{ color: SEVERITY_COLOR[check.level === 'missed' ? 'bad' : 'warn'], fontSize: 13, marginBottom: 8, marginLeft: 15 }}>
                    {check.level === 'missed' ? 'Connection missed at current times' : `Tight connection: ${Math.max(0, Math.round(check.slackSec / 60))} min to spare`}
                  </Text>
                ) : null}
              </View>
            );
          })}
          <Text style={{ color: t.muted, fontSize: 12, marginTop: 8 }}>
            {liveConfigured ? 'Live times from Transport for NSW where available, refreshed every 30 s.' : 'Scheduled times only (live data not set up).'} Walking paths come from routing.openstreetmap.de.
          </Text>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  map: { flex: 1 },
  top: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12 },
  back: { alignSelf: 'flex-start', borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7, marginTop: 6 },
  sheet: { maxHeight: '42%', borderTopWidth: 1, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  leg: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  legBar: { width: 5, borderRadius: 3 },
  keyRow: { flexDirection: 'row', alignItems: 'center' },
  keyDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 3 },
  keyLabel: { marginLeft: 4, fontSize: 12, fontWeight: '600', color: '#111827', backgroundColor: 'rgba(255,255,255,0.92)', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4, overflow: 'hidden' },
});
