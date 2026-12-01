#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# config.sh — build config for the MAIN Gramene release 70 (colden / _70_116).
#
# Adapted from the SorghumBase v11 build (subsites/sorghum/v11/build/config.sh) for
# the main release: dbName='search' (mongo search70), solr cores genes70/suggestions70
# (no species prefix), source DBs on colden (ensembl _70_116, compara_plants_70_116),
# 266 cores, 0 anchors, 24 variations, no MAKER/VEP. Drop this into release70/build/
# (replacing the sorghum config.sh) once the repos are checked out.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

# --- repo layout -------------------------------------------------------------
export RELEASE_ROOT="/usr/local/gramene/release70"
export BUILD_DIR="${RELEASE_ROOT}/build"
export MONGODB_REPO="${RELEASE_ROOT}/gramene-mongodb"
export MONGOCONFIG_REPO="${RELEASE_ROOT}/gramene-mongodb-config"
export SOLR_REPO="${RELEASE_ROOT}/gramene-solr"
export SWAGGER_REPO="${RELEASE_ROOT}/gramene-swagger"
export EBEYE_REPO="${RELEASE_ROOT}/gramene-ebeye"
export STATE_DIR="${BUILD_DIR}/.state"
export LOG_DIR="${BUILD_DIR}/logs"
export WORK_TMP="${BUILD_DIR}/tmp"

# --- node / heap -------------------------------------------------------------
export NODE_BIN="$(command -v node)"
export BIG_HEAP="--max-old-space-size=8192"
# suggestions/genes.js holds a per-gene map of transcript stable ids on top of the id,
# alt-id and tree maps: measured 6623 MB live after the mongo stream at release-70 scale
# (16.1M genes / 19.5M transcripts), and the terms aggregation that follows adds ~650 MB.
# BIG_HEAP leaves no GC headroom for that, and stage 65 recreates (empties) the suggestions
# core BEFORE generating this file, so an OOM here is an outage, not a retry.
export SUGGEST_HEAP="${SUGGEST_HEAP:---max-old-space-size=16384}"
export DUMP_HEAP="--max-old-space-size=4096"
export DUMP_PARALLELISM="${DUMP_PARALLELISM:-6}"

# --- target databases (DERIVED from collections.js: dbName='search', dbVersion='70') ---
_mongo_json="$("${NODE_BIN}" -e 'try{var c=require("'"${MONGOCONFIG_REPO}"'/collections.js");process.stdout.write(JSON.stringify(c.getMongoConfig()));setTimeout(()=>process.exit(0),50)}catch(e){process.stderr.write("CONFIG_LOAD_FAILED: "+e.message);process.exit(3)}' 2>/dev/null || true)"
if [ -z "${_mongo_json}" ]; then
  echo "FATAL: could not load ${MONGOCONFIG_REPO}/collections.js (need the main_v70 branch, dbName='search')" >&2
  return 1 2>/dev/null || exit 1
fi
export MONGO_HOST="$(echo "$_mongo_json" | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).host))')"
export MONGO_PORT="$(echo "$_mongo_json" | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).port))')"
export DB_VERSION="$(echo "$_mongo_json" | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')"
export MONGO_DB="$(echo "$_mongo_json" | "${NODE_BIN}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).db))')"   # search70
export MONGO_URI="mongodb://${MONGO_HOST}:${MONGO_PORT}"

# --- solr cores: MAIN release uses bare genes<N>/suggestions<N> (no species prefix) ---
export SPECIES="gramene"                                       # for log messages only
export PREV_DB="search$((DB_VERSION-1))"                       # search69
# Both honour an override from the environment so a core can be rebuilt ALONGSIDE the live one
# and swapped in (CoreAdmin SWAP) instead of being recreated in place. That matters because
# solr_recreate_core does UNLOAD&deleteIndex=true: re-running 60 or 65 against a live core
# destroys the served index first and leaves it empty for the whole rebuild, with no backup.
export SOLR_GENES_CORE="${SOLR_GENES_CORE:-genes${DB_VERSION}}"            # genes70
export SOLR_SUGG_CORE="${SOLR_SUGG_CORE:-suggestions${DB_VERSION}}"        # suggestions70
export PREV_GENES_CORE="genes$((DB_VERSION-1))"               # genes69 (conf template + diffs)
export PREV_SUGG_CORE="suggestions$((DB_VERSION-1))"
# The core the LIVE r69 site serves, and so the source of saved_search tags for
# `make restore-saved-search`. NB this is a core NAME, not a directory: the core named
# genes69 has instanceDir /solr/data/genes69c, while the directory literally called
# genes69 is a disposable copy. Always address it by name.
export PREV_LIVE_GENES_CORE="${PREV_LIVE_GENES_CORE:-genes69}"

# --- solr gene attribute tables -- main release has NO sorghum MAKER/VEP; leave empty
# (stage 60 warns + skips a missing table). grassius_homolog still projects fresh.
export MAKER_TABLE="${MAKER_TABLE:-}"
export VEP_TABLE="${VEP_TABLE:-}"

# --- gene stable id collisions ------------------------------------------------
# 40_genes_dump refuses to pass dumps in which two genomes claim the same gene stable id, because
# <db>.genes and the Solr core both key on it, so one copy would silently replace the other. List
# "genomeA:genomeB" pairs here ONLY after examining them and accepting the loss; anything not
# listed fails the stage. Empty is the correct value for a healthy release.
export STABLE_ID_COLLISION_ALLOW="${STABLE_ID_COLLISION_ALLOW:-}"

# --- FTP site files built by the pipeline (68_ftp_split_genes) ----------------
# Staged here, then copied to the FTP site by hand as <release>/<subdir>/. Kept with the
# release (gitignored) rather than in shared /scratch/olson, because these are per-release
# files whose names carry the release number, unlike the per-genome FASTA/GFF3 dumps.
export FTP_OUT_DIR="${FTP_OUT_DIR:-${BUILD_DIR}/ftp}"

# --- services ----------------------------------------------------------------
export SOLR_URL="${SOLR_URL:-http://localhost:8983/solr}"
export SOLR_DATA_DIR="${SOLR_DATA_DIR:-/solr/data}"
# Measured against search70.maps' 267 genomes: localhost:3000 resolves 17, the SorghumBase
# pan-site panel (pansite-ensembl-115) resolves 18, and the public plants REST resolves
# ALL 267. v11 moved to the pan-site because that IS its gene set; for the main release it
# would leave ~250 genomes unverified, which is what 10_maps.log already shows.
export ENSEMBL_REST="${ENSEMBL_REST:-https://rest.ensembl.org}"
export REDIS_HOST="${REDIS_HOST:-localhost}"
export REDIS_PORT="${REDIS_PORT:-6379}"
export REDIS_HOMOLOG_DB=9
export REDIS_GENERIF_DB=3

# --- ensembl mysql source (colden) — read from ensembl_db_info.json ----------
export ENSEMBL_DB_INFO="${MONGODB_REPO}/ensembl_db_info.json"
if [ -f "${ENSEMBL_DB_INFO}" ]; then
  export COMPARA_DB="$("${NODE_BIN}" -e 'console.log(require("'"${ENSEMBL_DB_INFO}"'").compara.database)')"   # ensembl_compara_plants_70_116
  export MYSQL_HOST="$("${NODE_BIN}" -e 'console.log(require("'"${ENSEMBL_DB_INFO}"'").compara.host)')"        # colden
  export MYSQL_USER="$("${NODE_BIN}" -e 'console.log(require("'"${ENSEMBL_DB_INFO}"'").compara.user)')"
  export MYSQL_PASS="$("${NODE_BIN}" -e 'console.log(require("'"${ENSEMBL_DB_INFO}"'").compara.password||"")')"
fi

# --- preflight invariants (release70 on colden, discovered) ------------------
export EXPECT_CORES=267        # 266 *_core_70_116_* on colden + 1 borrowed prev-release core:
                              # lathyrus_sativus_core_69_114_1 (its _70_116 core is an empty shell,
                              # but lathyrus IS in compara_plants_70_116; the 69 core has the SAME
                              # assembly JIC_Lsat_v2.1.1 / 2024-04 geneset, 31719 genes, and 100% of
                              # compara70's lathyrus stable_ids resolve against it — so homologs/trees
                              # resolve with no dangling refs. Drop to 266 + remove the json entry once
                              # lathyrus_sativus_core_70_116_1 is loaded on colden.
export EXPECT_ANCHORS=0        # main release: no pan-genome anchors
# get_ensembl_db_info.js discovers cores only, so the 24 *_variation_70_116_* dbs on colden
# were added to ensembl_db_info.json's "variations" array by hand (matched by the _variation_70_116_
# name pattern). Only 2 carry QTLs (oryza_sativa ~8.3k, sorghum_bicolor ~5.8k) which stage
# 20_variation loads into the qtls collection; the rest are present for VEP (still disabled).
export EXPECT_VARIATIONS=24

export MONGOSH="$(command -v mongosh || command -v mongo)"
