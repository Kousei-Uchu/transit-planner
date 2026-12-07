import { createReadStream, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * Splits one CSV line into fields. Handles quoted fields, commas inside quotes
 * and doubled quotes ("") as an escaped quote.
 * Limitation: a quoted field containing a line break is not supported (GTFS almost never has one).
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (inQuotes) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

/**
 * Streams a CSV file as one object per row, keyed by the header names.
 * Memory use stays flat even for GTFS files with tens of millions of rows.
 * Yields nothing if the file does not exist (optional GTFS files such as calendar_dates.txt).
 */
export async function* readCsv(path: string): AsyncGenerator<Record<string, string>> {
  if (!existsSync(path)) return;

  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  let header: string[] | undefined;

  for await (const rawLine of lines) {
    // Strip a UTF-8 byte order mark from the first line, and skip blank lines.
    const line = header ? rawLine : rawLine.replace(/^\uFEFF/, '');
    if (line.trim() === '') continue;

    const fields = parseCsvLine(line);
    if (!header) {
      header = fields.map((name) => name.trim());
      continue;
    }

    const row: Record<string, string> = {};
    for (let i = 0; i < header.length; i++) row[header[i]] = fields[i] ?? '';
    yield row;
  }
}
