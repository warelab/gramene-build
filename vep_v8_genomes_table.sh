#!/usr/bin/env bash
# vep_v8_genomes_table.sh — rebuild VEP_TABLE_EXTRA: LoF alleles for the three genomes that
# rice v8 had and v9's SNPeff table does not (Azucena, Zhenshan 97, Liu Xu).
#
# Input is v8's per-genome long tables (gene, <genome>__<study>, NAT, consequence, het|homo,
# accessions), run through v8's own munge_vep.pl, so the result is what fed oryza_genes8.
# Writes ${VEP_TABLE_EXTRA}; nothing else. To put it in a loaded core without a rebuild:
#   node attr_table_to_atomic.js < "$VEP_TABLE_EXTRA" > x.ndjson
#   REMOVE_SCOPE='system_name:(oryza_sativaazucena OR oryza_sativazs97 OR oryza_sativa125827)' \
#     node solr_atomic_attr.js "$SOLR_URL/$SOLR_GENES_CORE" x.ndjson
# REMOVE_SCOPE is required there: without it the remove pass targets every other VEP gene.
set -euo pipefail
cd "$(dirname "$0")"
. ./config.sh
V8="${V8_VEP_DIR:-${RELEASE_ROOT}/../v8/gramene-solr/vep}"
GENOMES="oryza_sativaazucena oryza_sativazs97 oryza_sativa125827"
[ -n "${VEP_TABLE_EXTRA:-}" ] || { echo "VEP_TABLE_EXTRA is not set" >&2; exit 1; }
inputs=()
for g in ${GENOMES}; do
  [ -s "${V8}/${g}.txt" ] || { echo "missing v8 table: ${V8}/${g}.txt" >&2; exit 1; }
  inputs+=("${V8}/${g}.txt")
done
[ -s "${V8}/munge_vep.pl" ] || { echo "missing ${V8}/munge_vep.pl" >&2; exit 1; }
cat "${inputs[@]}" | perl "${V8}/munge_vep.pl" > "${VEP_TABLE_EXTRA}.tmp"
rows=$(( $(wc -l < "${VEP_TABLE_EXTRA}.tmp") - 1 ))
[ "${rows}" -eq 51206 ] || { echo "expected 51206 rows, got ${rows} — not replacing ${VEP_TABLE_EXTRA}" >&2; exit 1; }
mv "${VEP_TABLE_EXTRA}.tmp" "${VEP_TABLE_EXTRA}"
echo "wrote ${VEP_TABLE_EXTRA}: ${rows} genes" >&2
