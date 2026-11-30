// Impor harga PL dari Excel lewat terminal: node scripts/import-pl.js "path\ke\file.xlsx"
// (alternatif dari tombol "Impor Excel PL" di halaman web)
import fs from 'node:fs';
import { parseWorkbook } from '../src/importer.js';
import { matchItems } from '../src/matcher.js';
import { readJson, writeJson } from '../src/store.js';

const file = process.argv[2];
if (!file) { console.error('Pakai: node scripts/import-pl.js "file.xlsx"'); process.exit(1); }
const { entries, report } = parseWorkbook(fs.readFileSync(file));
const cache = readJson('cache.json', { items: [] });
const { matches, ambiguous } = matchItems(cache.items, entries);
writeJson('pl.json', { entries, report, importedAt: new Date().toISOString(), ambiguous });
writeJson('matches.json', matches);
console.table(report);
console.log(`Entri PL: ${entries.length} | cocok dgn item Accurate: ${Object.keys(matches).length} | SKU ambigu dibuang: ${ambiguous}`);
