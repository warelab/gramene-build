#!/usr/bin/env bash
# 68_ftp_split_genes — the FTP site's splitgenes/ directory for this release:
#   ${FTP_OUT_DIR}/splitgenes/split_genes.grm${DB_VERSION}
#   ${FTP_OUT_DIR}/splitgenes/1_ReadMe_SplitGenesBySpecies.txt
#
# Built from this release's genes core (homology__gene_split, canonical_transcript__attr_s),
# which is what r69's files were cut from -- see split_genes_ftp.js for that evidence, for what
# the README's per-genome count means, and for the three r69 hand edits this does NOT repeat.
#
# Reads the LOCAL core on purpose: during a build the release is not public yet, so the public
# API that the old gramene-search-scripts/dump_split_genes.js queried would describe the
# previous release.
#
# Writes nothing if the core is inconsistent (split_genes_ftp.js exits 1 before any write), and
# writes via .part + rename, so the stamp means a complete, checked pair of files. Idempotent;
# a few seconds.
cd "$(dirname "$0")/.."
. ./config.sh
. ./lib.sh
stage_begin 68_ftp_split_genes

solr_core_exists "${SOLR_GENES_CORE}" || die "genes core ${SOLR_GENES_CORE} does not exist -- run 60_solr_genes"
gdocs="$(solr_numdocs "${SOLR_GENES_CORE}")"
[ "${gdocs:-0}" -gt 0 ] || die "genes core ${SOLR_GENES_CORE} is empty -- run 60_solr_genes"
ok "genes core ${SOLR_GENES_CORE}: ${gdocs} docs"

# Ensembl version for the README's GrameneNNEnsemblMMM, from the compara db name
# (ensembl_compara_plants_70_116 -> 116), unless set explicitly.
ens="${ENSEMBL_VERSION:-${COMPARA_DB##*_}}"
[[ "${ens}" =~ ^[0-9]+$ ]] || die "cannot derive the Ensembl version from COMPARA_DB='${COMPARA_DB}' -- set ENSEMBL_VERSION"

# The previous release's core is optional: it only adds the lost-genome report and the shrink
# refusal, so its absence (a first build, or a host without it) is not a reason to fail.
prev_args=()
if solr_core_exists "${PREV_GENES_CORE}"; then
  prev_args=(--prev "${SOLR_URL}/${PREV_GENES_CORE}")
else
  warn "previous genes core ${PREV_GENES_CORE} not found -- skipping the release-over-release comparison"
fi

out="${FTP_OUT_DIR}/splitgenes"
"${NODE_BIN}" "${BUILD_DIR}/split_genes_ftp.js" \
  --core "${SOLR_URL}/${SOLR_GENES_CORE}" --out "${out}" \
  --release "${DB_VERSION}" --ensembl "${ens}" "${prev_args[@]}" \
  || die "split_genes_ftp.js failed -- nothing was written"

assert_nonempty_file "${out}/split_genes.grm${DB_VERSION}"
assert_nonempty_file "${out}/1_ReadMe_SplitGenesBySpecies.txt"

# The data file must have one row per split gene in the core, plus the header.
want="$(curl -s "${SOLR_URL}/${SOLR_GENES_CORE}/select?q=homology__gene_split:*&rows=0&wt=json" \
  | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).response.numFound))')"
have="$(($(wc -l < "${out}/split_genes.grm${DB_VERSION}") - 1))"
[ "${have}" -eq "${want}" ] || die "split_genes.grm${DB_VERSION} has ${have} rows, the core has ${want} split genes"
ok "split_genes.grm${DB_VERSION}: ${have} rows = ${want} split genes in ${SOLR_GENES_CORE}"
log "copy ${out}/ to the FTP site as <release>/splitgenes/"

stage_end
