#!/usr/bin/env python3
"""
Turns the Transport for NSW "Open Data Opal Distance Tables and Opal Fare Values" workbook into
packages/fares/opal-tables/rail-track-distance.json (train and metro track distance between every pair of stations).

  python3 tools/fares-data/build-rail-distances.py path/to/open-data-opal-distance-tables-2026-06.xlsx

Uses the sheet "2026 New Rail Track Distance" (lower triangle, km over the track). Needs openpyxl.
Output: { source, sheet, names: [station names], tsn: [ids], rows: [[km to station 0..i-1] for each station i] }.
"""
import json, re, sys
import openpyxl

SHEET = '2026 New Rail Track Distance'
src = sys.argv[1]
wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
rows = [list(r) for r in wb[SHEET].iter_rows(values_only=True)]
header = rows[0]
body = [r for r in rows[1:] if r[2]]
names = [re.sub(r'\s+', ' ', str(r[2])).strip() for r in body]
tsn = [r[1] for r in body]
# the column headers must be the same stations in the same order as the rows
cols = [re.sub(r'\s+', ' ', str(h)).strip() for h in header[3:3 + len(names)]]
assert cols == names, 'row and column order differ'
out = []
for i, r in enumerate(body):
    vals = []
    for j in range(i):
        v = r[3 + j]
        assert isinstance(v, (int, float)), f'missing distance {names[i]} / {names[j]}: {v!r}'
        vals.append(round(float(v), 2))
    out.append(vals)
json.dump({'source': 'Transport for NSW open data, Opal Distance Tables and Opal Fare Values (June 2026)', 'sheet': SHEET,
           'names': names, 'tsn': tsn, 'rows': out}, open('packages/fares/opal-tables/rail-track-distance.json', 'w'), separators=(',', ':'))
print(len(names), 'stations written')
