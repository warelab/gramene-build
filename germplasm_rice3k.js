#!/usr/bin/env node
// germplasm_rice3k.js — write germplasm records for the Rice 3K accession ids that the
// v8-genomes LoF table (VEP_TABLE_EXTRA) uses, as mongoimport JSONL on stdout.
//
// Why: Azucena, ZS97 and Liu Xu carry Rice 3K LoF calls restored from v8. ZS97 and Liu Xu
// name accessions by 3K id (IRIS_313-…, CX…, B…), Azucena by ENA sample (ERS…). The 19K-RGP
// germplasm set knows the same accessions as IRGC_<n>, so without these records the
// Germplasm tab shows bare ids, with no name, subpopulation or stock-centre link.
//
// Each 3K id starts from its record in <SRC_DB>.germplasm pop_id 6 (v8's curated 3K set) and is
// matched to the 19K-RGP record of the same accession in <MONGO_DB>.germplasm, which then
// supplies name, subpopulation and the id the UI links with. Routes, first hit wins:
//   irgc  v8's IRRI id is the line's IRGC number        -> ens_id IRGC_<n>
//   ers   the 19K-RGP set holds the line's ENA sample    -> ens_id ERS…
//   caas  v8's CNCG/CAAS id                              -> same germplasm_dbid under 3K-China
//   name  v8's "NAME::IRGC n-1" names exactly one 19K-RGP record
// Unmatched ids keep the v8 record. An IRRI id there is a GRIN-Global number, which the UI's
// Genesys link cannot use, so germplasm_dbid is blanked rather than left to 404.
// Every ERS id not already in the 19K-RGP set gets a copy of its 3K id's record.
//
// usage: MONGO_DB=oryza10 SRC_DB=oryza8 node germplasm_rice3k.js data/ena_PRJEB6180_samples.tsv > data/germplasm_rice3k.jsonl
//   The ENA file is the project's sample list (ERS <-> 3K id), fetched 2026-12-08 from
//   https://www.ebi.ac.uk/ena/portal/api/search?result=sample&query=study_accession%3DPRJEB6180
//     &fields=sample_accession,secondary_sample_accession,sample_alias,sample_title,scientific_name&format=tsv&limit=0
//   SHOW_DIFFERS=1 lists every match whose two names differ (transliterations, pedigrees).
// Read-only on both databases. Records get _id rice3k_<ens_id> and pop_id 6, as in v8.

'use strict';
const fs = require('fs');
const path = require('path');
const MongoClient = require(path.join(__dirname, '..', 'gramene-mongodb', 'node_modules', 'mongodb')).MongoClient;

const URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB = process.env.MONGO_DB;
const SRC_DB = process.env.SRC_DB;
const ENA = process.argv[2];
if (!DB || !SRC_DB || !ENA) { console.error('usage: MONGO_DB=<db> SRC_DB=<v8 db> germplasm_rice3k.js <ena_samples.tsv>'); process.exit(1); }

const norm = s => String(s || '').replace(/[\s_]+/g, ' ').trim().toLowerCase();

(async function main() {
  // ENA: ERS <-> 3K id
  const lines = fs.readFileSync(ENA, 'utf8').split(/\r?\n/).filter(Boolean);
  const head = lines.shift().split('\t');
  const iErs = head.indexOf('secondary_sample_accession'), iAlias = head.indexOf('sample_alias');
  if (iErs < 0 || iAlias < 0) throw new Error('ENA file lacks secondary_sample_accession/sample_alias columns');
  const ersOf = new Map(), aliasOf = new Map();
  for (const l of lines) {
    const f = l.split('\t');
    if (!/^ERS\d+$/.test(f[iErs]) || !/^[A-Za-z0-9_-]+$/.test(f[iAlias])) throw new Error('unexpected ENA row: ' + l);
    if (ersOf.has(f[iAlias]) || aliasOf.has(f[iErs])) throw new Error('ENA mapping is not one-to-one at ' + l);
    ersOf.set(f[iAlias], f[iErs]); aliasOf.set(f[iErs], f[iAlias]);
  }

  const client = await MongoClient.connect(URI, { useNewUrlParser: true, useUnifiedTopology: true });
  const v8 = await client.db(SRC_DB).collection('germplasm').find({ pop_id: '6' }).toArray();
  const base = await client.db(DB).collection('germplasm').find({ _id: { $not: /^rice3k_/ } }).toArray();
  await client.close();
  const baseById = new Map(base.map(d => [d.ens_id, d]));
  const one = (m, k, d) => m.set(k, m.has(k) ? null : d);   // null = ambiguous key
  const baseByCaas = new Map(), baseByName = new Map();
  for (const d of base) {
    if (d.stock_center === '3K-China' && d.germplasm_dbid) one(baseByCaas, d.germplasm_dbid, d);
    if (/::/.test(d.pub_id || '')) one(baseByName, norm(d.pub_id), d);
  }

  const stat = { v8: v8.length, ena: aliasOf.size, irgc: 0, ers: 0, caas: 0, name: 0, v8_only: 0, v8_irri_dbid_blanked: 0,
    name_differs: 0, ers_written: 0, ers_already_in_base: 0, ena_alias_without_v8: 0 };
  const differs = [];
  const rec = new Map();   // 3K id -> record body
  for (const d of v8) {
    let hit = null, how = null;
    const tryRoute = (name, doc) => { if (!hit && doc) { hit = doc; how = name; } };
    if (d.stock_center === 'IRRI' && /^\d+$/.test(d.germplasm_dbid || '')) tryRoute('irgc', baseById.get('IRGC_' + d.germplasm_dbid));
    if (ersOf.has(d.ens_id)) tryRoute('ers', baseById.get(ersOf.get(d.ens_id)));
    if (d.stock_center === 'CNCG/CAAS' && d.germplasm_dbid) tryRoute('caas', baseByCaas.get(d.germplasm_dbid));
    if (/::/.test(d.pub_id || '')) tryRoute('name', baseByName.get(norm(d.pub_id)));
    if (hit) {
      stat[how]++;
      if (norm(hit.pub_id) !== norm(d.pub_id)) { stat.name_differs++; differs.push([how, d.ens_id, d.pub_id, hit.ens_id, hit.pub_id]); }
      rec.set(d.ens_id, { pop_id: '6', pub_id: hit.pub_id, subpop: hit.subpop, germplasm_dbid: hit.germplasm_dbid, stock_center: hit.stock_center });
    } else {
      stat.v8_only++;
      let dbid = d.germplasm_dbid || '';
      if (d.stock_center === 'IRRI' && dbid) { dbid = ''; stat.v8_irri_dbid_blanked++; }
      rec.set(d.ens_id, { pop_id: '6', pub_id: d.pub_id, subpop: '?', germplasm_dbid: dbid, stock_center: d.stock_center || '' });
    }
  }

  const out = [];
  for (const [id, r] of rec) out.push(Object.assign({ _id: 'rice3k_' + id, ens_id: id }, r));
  for (const [ers, alias] of aliasOf) {
    if (baseById.has(ers)) { stat.ers_already_in_base++; continue; }
    const r = rec.get(alias);
    if (!r) { stat.ena_alias_without_v8++; continue; }
    out.push(Object.assign({ _id: 'rice3k_' + ers, ens_id: ers }, r)); stat.ers_written++;
  }
  out.sort((a, b) => a._id < b._id ? -1 : a._id > b._id ? 1 : 0);
  for (const d of out) process.stdout.write(JSON.stringify(d) + '\n');
  stat.written = out.length;
  console.error(JSON.stringify(stat, null, 1));
  if (process.env.SHOW_DIFFERS) console.error('matched under a different name (route, 3K id, v8 name, matched id, matched name):\n' + differs.map(m => '  ' + m.join(' | ')).join('\n'));
})().catch(e => { console.error('germplasm_rice3k failed:', e); process.exit(1); });
