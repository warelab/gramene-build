#!/usr/bin/env bash
# 12_synteny — load the compara database's synteny blocks into the mongo `synteny` collection.
#
# The Ensembl REST API cannot return synteny blocks, so they are served from mongo by the site
# API (/synteny) instead. See gramene-mongodb/synteny/load.js for the document shape and for
# what is checked: every block's genomes must be genomes of this site on the same assembly
# (maps.assembly_default), which is why this runs after 10_maps.
#
# Nothing downstream consumes the collection — the API reads it at request time — so this stage
# gates no other stage. A compara with no synteny analyses (the rice site) leaves the collection
# empty and is not an error. The loader builds the new collection beside the old one and renames
# it into place, so re-running on a live site never serves a partial collection. Idempotent;
# about a minute.
cd "$(dirname "$0")/.."
. ./config.sh
. ./lib.sh
stage_begin 12_synteny

assert_mongo_min maps 1

cd "${MONGODB_REPO}/synteny"
run "${NODE_BIN}" load.js || die "synteny load failed — the previous synteny collection (if any) was left in place"

n="$(mongo_count synteny)"
[ $(( ${n:-0} % 2 )) -eq 0 ] || die "synteny has ${n} documents; every block is stored from both sides, so the count must be even"
left="$(mongo_count synteny_loading)"
[ "${left:-0}" -eq 0 ] || die "a synteny_loading collection was left behind (${left} documents)"
log "synteny: ${n} documents ($(( ${n:-0} / 2 )) blocks), $(mongo_eval "db.synteny.distinct('system_name').length") genomes"
stage_end
