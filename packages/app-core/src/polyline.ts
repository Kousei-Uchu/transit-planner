/** Google's encoded polyline format (5 decimal places), as the TfNSW Toll Calculator's match call takes. */
export function encodePolyline(points: readonly { lat: number; lon: number }[]): string {
  let out = '';
  let lastLat = 0, lastLon = 0;
  const put = (delta: number): void => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5), lon = Math.round(p.lon * 1e5);
    put(lat - lastLat);
    put(lon - lastLon);
    lastLat = lat;
    lastLon = lon;
  }
  return out;
}
