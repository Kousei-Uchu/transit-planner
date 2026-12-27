import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeAlertsLite, safeWebUrl } from '@transit/realtime';
import { decodeAlerts } from '../src/decode-alerts';

// The dependency-free alerts decoder the iPhone app uses (v72) must give exactly what the proxy's protobufjs decoder gives.
const sample = new Uint8Array(readFileSync(new URL('./fixtures/sample-alerts.pb', import.meta.url)));

describe('decodeAlertsLite', () => {
  const reference = decodeAlerts(sample);
  const lite = decodeAlertsLite(sample);

  it('gives the same alerts, in the same order, as the protobufjs decoder', () => {
    expect(lite.alerts.map((a) => a.id)).toEqual(reference.alerts.map((a) => a.id));
    for (let i = 0; i < reference.alerts.length; i++) expect(lite.alerts[i], reference.alerts[i]!.id).toEqual(reference.alerts[i]);
    expect(lite.stats).toEqual(reference.stats);
    expect(lite.feedTimeMs).toBe(reference.feedTimeMs);
  });

  it('gives the same alerts without a URL parser, as inside JavaScriptCore', () => {
    for (const alert of reference.alerts) {
      if (alert.url) expect(safeWebUrl(alert.url, false), alert.id).toBe(alert.url);
    }
  });

  it('checks links the same way with and without a URL parser', () => {
    const cases = ['https://transportnsw.info/alerts', 'HTTPS://Example.COM', 'http://a.b:8080/x?y=1#z', 'javascript:alert(1)', 'ftp://x.y/', 'not a link', 'https://exa mple.com/'];
    for (const text of cases) expect(safeWebUrl(text, false), text).toBe(safeWebUrl(text, true));
  });

  it('refuses a cut-off feed and reads an empty one', () => {
    expect(() => decodeAlertsLite(sample.slice(0, sample.length - 5))).toThrow(/Truncated|Bad/);
    expect(decodeAlertsLite(new Uint8Array([])).alerts).toEqual([]);
  });
});
