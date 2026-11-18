// transcript_id_table.js — every transcript stable id, as a gene-level attribute, so that
// searching a transcript id finds its gene.
//
// Why this exists: a gene was reachable by its transcript NAME but not by the transcript's
// stable id. Os02t0640500-01 matched nothing anywhere, while SIT1-201 (the same transcript's
// RAP-DB name, carried on gene.xrefs as RAP-DB_trans_name) matched Os02g0640500, because
// `copyField *__xrefs -> text` puts xrefs in the free-text field and nothing put transcript
// ids anywhere searchable. Transcript ids never entered mongo2solr.join.js's `uniq` map, so
// they were absent from `_terms`; and `_terms` is not copied to `text` either, so even adding
// them there would not have made free-text search see them. Confirmed absent from
// suggestions69, suggestions70, oryza_suggestions9 and sorghum_suggestions11 alike -- this
// was never implemented, it is not a v70 regression.
//
// The field name uses the house __attr_ss convention so the EXISTING atomic tooling applies
// unchanged: it matches the `*_attr_ss` dynamicField (string, indexed, stored, multiValued)
// and attr_table_to_atomic.js's ^\w+_attr_[sif]s?$ column pattern. Deliberately NO
// `capabilities` column -- every gene has at least one transcript (verified: 0 genes with
// none across all 16,127,051), so a capability token would be universal and useless. Its
// absence also means solr_atomic_attr.js skips its remove pass, which is correct here since
// there are no drop-outs to clear.
//
// Exact free-text matching comes from `copyField transcript_ids__attr_ss -> text` in
// genes/conf/managed-schema; `text` is a subword type, so prefixes work too.
//
// run: mongosh "$MONGO_URI/$MONGO_DB" transcript_id_table.js > transcript_id_attrib_table.txt
// (the connected db is `db`)

print('id\ttranscript_ids__attr_ss');

var genes = 0, emitted = 0, ids_total = 0, no_transcripts = 0, no_id = 0;

db.genes.find({}, { 'gene_structure.transcripts.id': 1 }).forEach(function (g) {
  genes++;
  var ts = (g.gene_structure && g.gene_structure.transcripts) || [];
  if (!ts.length) { no_transcripts++; return; }
  var seen = {}, ids = [];
  ts.forEach(function (t) {
    // A transcript with no id would silently become an empty comma field, which the
    // converter reads as {set: null} -- so count it rather than emit it.
    if (!t || !t.id) { no_id++; return; }
    if (!seen[t.id]) { seen[t.id] = 1; ids.push(t.id); }
  });
  if (!ids.length) return;
  // comma-joined: that is how the _ss suffix is split. Transcript ids contain no comma.
  print(g._id + '\t' + ids.join(','));
  emitted++;
  ids_total += ids.length;
});

// NOTE: no stdout diagnostics. mongosh routes console.error to stdout, and
// attr_table_to_atomic.js treats every non-header line as a data row -- it does not skip
// '#' comments -- so a summary line here would become a doc with id "# genes=...".
// grassius_homolog_table.js carries the same warning. The caller counts rows instead;
// the counters above are kept because they cost nothing and are useful under a debugger.
