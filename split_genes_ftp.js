#!/usr/bin/env node
// split_genes_ftp.js — the FTP site's splitgenes/ directory for one release:
//   split_genes.grm<N>                 GENOME  GENE  TRANSCRIPT, one row per split-gene fragment
//   1_ReadMe_SplitGenesBySpecies.txt   prose + split-gene-model counts per genome
//
// Source is the release's own genes core, not compara and not the public API. This is the
// approach of the earlier gramene-search-scripts/dump_split_genes.js (q=homology__gene_split:*,
// emitting system_name / id / canonical_transcript__attr_s), and it is what the r69 file was
// cut from: all 37,781 r69 rows have exactly genes69's canonical_transcript__attr_s, every r69
// gene is a genes69 split gene, and 111 of the 113 genomes the two share have identical counts.
// Querying the LOCAL core matters because during a build the new release is not public yet.
//
// What the README counts. Its "split gene count" is NOT the number of rows: actinidia_chinensis
// had 152 rows and a count of 74. It is the number of split-gene MODELS -- groups of fragments
// predicted to be one gene. homology__gene_split lists a gene's whole group (itself included),
// so a model is a connected component of that relation. Computed that way from genes69 the
// counts reproduce the r69 README for 112 of its 113 genomes; the one miss is the next point.
//
// Deliberately NOT reproduced from r69: that file labels 410 Chinese Spring genes
// (TraesCS1A02G066500 is IWGSC RefSeq) as triticum_aestivum_alchemy, which genes69 correctly
// has under triticum_aestivum; it drops lactuca_sativa, malus_domestica_golden, prunus_avium
// and quercus_lobata, which genes69 has; and its data file has CRLF line endings although its
// README does not. All three look like hand edits after the dump. This script writes the core
// as it is, with LF endings.
//
// Refuses to write anything (exit 1) if the core is internally inconsistent: a fetch that
// returns fewer docs than numFound, a split gene without a canonical transcript, a partner id
// that is not itself a split gene, or a model whose fragments are in different genomes. The
// last is the class of error r69 shipped, caught at the source instead of after publication.
//
// usage: node split_genes_ftp.js --core <solr core url> --out <dir> --release <N>
//                                --ensembl <N> [--prev <solr core url>]
//   --prev  previous release's genes core: reports genomes that lost all their split genes and
//           refuses a total that fell below half of the previous one (ALLOW_SHRINK=1 overrides).
'use strict';
const fs = require('fs');
const path = require('path');

function arg(name, required) {
  const i = process.argv.indexOf('--' + name);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  if (required && !v) { console.error(`missing --${name}`); process.exit(2); }
  return v;
}
const CORE = arg('core', true).replace(/\/$/, '');
const OUT = arg('out', true);
const RELEASE = arg('release', true);
const ENSEMBL = arg('ensembl', true);
const PREV = arg('prev', false);
const ALLOW_SHRINK = process.env.ALLOW_SHRINK === '1';

const DATA_NAME = `split_genes.grm${RELEASE}`;
const README_NAME = '1_ReadMe_SplitGenesBySpecies.txt';
const Q = 'homology__gene_split:*';
const PAGE = 10000;

const fail = (msg) => { console.error(`FATAL: ${msg}`); process.exit(1); };

async function solr(core, params) {
  const url = `${core}/select?${new URLSearchParams({ wt: 'json', ...params })}`;
  const r = await fetch(url);
  if (!r.ok) fail(`${r.status} ${r.statusText} from ${url}`);
  return r.json();
}

async function perGenomeCounts(core) {
  const d = await solr(core, {
    q: Q, rows: 0, facet: 'true', 'facet.field': 'system_name',
    'facet.limit': -1, 'facet.mincount': 1,
  });
  const ff = d.facet_counts.facet_fields.system_name;
  const m = new Map();
  for (let i = 0; i < ff.length; i += 2) m.set(ff[i], ff[i + 1]);
  return { total: d.response.numFound, byGenome: m };
}

// Atomic write: a killed run must not leave a truncated file under its final name.
function writeAtomic(file, text) {
  const part = file + '.part';
  fs.writeFileSync(part, text);
  fs.renameSync(part, file);
}

(async () => {
  // gene_idx is the house species ranking, so rows come out arabidopsis, rice, maize, sorghum,
  // ... exactly as r69's did. id is the cursorMark tiebreaker (cursorMark needs the uniqueKey).
  const docs = [];
  let cursor = '*', numFound = -1;
  for (;;) {
    const d = await solr(CORE, {
      q: Q, rows: PAGE, cursorMark: cursor, sort: 'gene_idx asc,id asc',
      fl: 'id,system_name,canonical_transcript__attr_s,homology__gene_split',
    });
    numFound = d.response.numFound;
    docs.push(...d.response.docs);
    if (d.nextCursorMark === cursor) break;
    cursor = d.nextCursorMark;
  }
  console.log(`fetched ${docs.length} split genes from ${CORE}`);

  // ---- consistency gates: nothing is written unless all of them pass ----
  if (!docs.length) fail(`no split genes in ${CORE} -- is ${Q} populated?`);
  if (docs.length !== numFound) fail(`paged ${docs.length} docs but numFound is ${numFound}`);

  const byId = new Map();
  for (const d of docs) {
    if (byId.has(d.id)) fail(`duplicate gene id ${d.id}`);
    byId.set(d.id, d);
  }
  const noTx = docs.filter((d) => !d.canonical_transcript__attr_s);
  if (noTx.length) fail(`${noTx.length} split genes have no canonical_transcript__attr_s, e.g. ${noTx.slice(0, 3).map((d) => d.id).join(' ')}`);
  const noSys = docs.filter((d) => !d.system_name);
  if (noSys.length) fail(`${noSys.length} split genes have no system_name, e.g. ${noSys[0].id}`);

  // union-find over the split relation -> split-gene models
  const parent = new Map();
  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); }
    return x;
  };
  const dangling = [];
  for (const d of docs) {
    for (const p of d.homology__gene_split || []) {
      if (!byId.has(p)) { dangling.push(`${d.id}->${p}`); continue; }
      parent.set(find(p), find(d.id));
    }
  }
  if (dangling.length) fail(`${dangling.length} split partners are not themselves split genes in the core, e.g. ${dangling.slice(0, 3).join(' ')}`);

  const models = new Map();       // root -> Set(system_name)
  for (const d of docs) {
    const r = find(d.id);
    if (!models.has(r)) models.set(r, new Set());
    models.get(r).add(d.system_name);
  }
  const cross = [...models.entries()].filter(([, s]) => s.size > 1);
  if (cross.length) fail(`${cross.length} split-gene models span more than one genome, e.g. ${cross[0][0]} in ${[...cross[0][1]].join(',')} -- a system_name or compara problem; refusing to publish it`);

  const modelsPerGenome = new Map();
  for (const s of models.values()) { const g = [...s][0]; modelsPerGenome.set(g, (modelsPerGenome.get(g) || 0) + 1); }
  const rowsPerGenome = new Map();
  for (const d of docs) rowsPerGenome.set(d.system_name, (rowsPerGenome.get(d.system_name) || 0) + 1);
  const genomes = [...modelsPerGenome.keys()].sort();
  console.log(`${models.size} split-gene models across ${genomes.length} genomes`);

  // ---- previous release: a report, plus one refusal for a gross loss ----
  if (PREV) {
    const prev = await perGenomeCounts(PREV.replace(/\/$/, ''));
    const missing = [...prev.byGenome.keys()].filter((g) => !rowsPerGenome.has(g)).sort();
    const gained = new Set(genomes.filter((g) => !prev.byGenome.has(g)));
    // A system_name that vanished may have been RENAMED rather than dropped: Ensembl 116 gave
    // eight r69 genomes accession-suffixed names (solanum_lycopersicum ->
    // solanum_lycopersicum_gca000188115v5cm), usually with a new assembly. Match a vanished name
    // to a genome new this release whose name extends it, so only real losses are warnings.
    const renamed = [], lost = [];
    for (const g of missing) {
      const succ = [...gained].filter((n) => n.startsWith(g + '_'));
      if (succ.length === 1) { renamed.push([g, succ[0]]); gained.delete(succ[0]); } else lost.push(g);
    }
    console.log(`previous release (${PREV}): ${prev.total} split genes in ${prev.byGenome.size} genomes`);
    console.log(`  genomes new this release: ${gained.size}`);
    if (renamed.length) {
      console.log(`  ${renamed.length} genome(s) renamed (split genes: previous -> now; a new assembly can move this a lot):`);
      for (const [g, n] of renamed) console.log(`    ${g} -> ${n} (${prev.byGenome.get(g)} -> ${rowsPerGenome.get(n)})`);
    }
    if (lost.length) {
      console.log(`  WARNING: ${lost.length} genome(s) had split genes last release and have none now:`);
      for (const g of lost) console.log(`    ${g} (was ${prev.byGenome.get(g)})`);
    } else {
      console.log('  no genome lost its split genes');
    }
    if (docs.length < prev.total * 0.5 && !ALLOW_SHRINK) {
      fail(`${docs.length} split genes is under half of the previous release's ${prev.total}; set ALLOW_SHRINK=1 if that is real`);
    }
  }

  // ---- write ----
  fs.mkdirSync(OUT, { recursive: true });
  const data = ['GENOME\tGENE\tTRANSCRIPT',
    ...docs.map((d) => `${d.system_name}\t${d.id}\t${d.canonical_transcript__attr_s}`)].join('\n') + '\n';
  writeAtomic(path.join(OUT, DATA_NAME), data);

  // Prose is r69's, with this release's numbers. "reference" is dropped from "plant reference
  // genomes" because the set now includes cultivar and pan-genome assemblies.
  const readme = [
    `Gene split models for ${genomes.length} plant genomes based on the latest Gramene release ${RELEASE} (Gramene${RELEASE}Ensembl${ENSEMBL}) are given.`,
    '',
    'The split gene models are commonly related to annotation artifacts where either a single gene is annotated as two or more genes due to incomplete evidence or the corresponding orthologous genes are fused, but split genes could also result from legitimate evolutionary processes. The Compara Gene Tree method predicts a special class of within-species paralogs called contiguous gene split.',
    '',
    'A contiguous gene split is called when the two apparently paralogous genes lie on the same strand and in close proximity (<1MB) but have no (or little) overlapping sequence.',
    '',
    `${DATA_NAME} lists every gene that is a fragment of a split gene model (${docs.length} genes in ${models.size} models), one per line: GENOME (system_name), GENE (stable id) and TRANSCRIPT (its canonical transcript).`,
    '',
    'Here is brief statistics of contiguous gene split models for each species.',
    '',
    'system_name\tsplit gene count',
    ...genomes.map((g) => `${g}\t${modelsPerGenome.get(g)}`),
  ].join('\n') + '\n';
  writeAtomic(path.join(OUT, README_NAME), readme);

  console.log(`wrote ${path.join(OUT, DATA_NAME)} (${docs.length} rows)`);
  console.log(`wrote ${path.join(OUT, README_NAME)} (${genomes.length} genomes)`);
})().catch((e) => fail(e.stack || String(e)));
