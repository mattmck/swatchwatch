#!/usr/bin/env bash
#
# bottle-replay-db.sh — the frozen catalog a bottle-eval recording belongs to (#543).
#
#   scripts/bottle-replay-db.sh snapshot <dir>   # read the catalog + eval labels into <dir>/*.csv
#   scripts/bottle-replay-db.sh load <dir>       # (re)create the local replay database from them
#   scripts/bottle-replay-db.sh seed             # (re)create it with only the migrations' dev seed (e2e fixtures)
#
# The sticker-read prompt lists the brand's catalog shades, so recorded answers only replay against
# the catalog they were recorded with. The snapshot is therefore kept next to the recording.
#
# snapshot reads with $REPLAY_SOURCE_PSQL (a psql command for the source database, default `psql`
# with the PG* variables of the shell). Read-only SELECTs; no user table and no user column is read,
# and private (`user_submitted`) shades are left out.
# load drops and recreates only $REPLAY_PGDATABASE (default swatchwatch_replay; the name must start
# with swatchwatch_replay) in the local dev Postgres, runs the migrations and loads the CSVs.
set -euo pipefail

FUNCTIONS_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMMAND="${1:-}"
DIR="${2:-}"
if [ "$COMMAND" != seed ] && { [ -z "$COMMAND" ] || [ -z "$DIR" ]; }; then sed -n '2,19p' "$0"; exit 1; fi

DB="${REPLAY_PGDATABASE:-swatchwatch_replay}"
case "$DB" in swatchwatch_replay*) ;; *) echo "REPLAY_PGDATABASE must start with swatchwatch_replay" >&2; exit 1 ;; esac
# The dev:infra Postgres (docker-compose.yml). Never taken from PG*: those may name another server.
local_env() {
  env -u DATABASE_URL PGHOST=localhost PGPORT="${REPLAY_PGPORT:-55432}" PGUSER=postgres \
    PGPASSWORD=swatchwatch_dev PGDATABASE="$DB" "$@"
}

recreate() {
  local_env PGDATABASE=postgres psql -X -q -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
  # node-pg-migrate directly: `npm run migrate` lets local.settings.json override PG*.
  (cd "$FUNCTIONS_ROOT" && local_env npx --no-install node-pg-migrate up --migrations-dir migrations --decamelize > /dev/null)
}

PUBLIC_SHADE="(SELECT shade_id FROM shade WHERE status <> 'user_submitted')"
TABLES=(brand brand_alias product_line shade shade_alias sku barcode finish_type finish_normalization
  data_source external_product shade_source_product bottle_eval_sample bottle_eval_frame)

columns() {
  case "$1" in
    brand) echo "brand_id,name_canonical" ;;
    brand_alias) echo "brand_alias_id,brand_id,alias" ;;
    product_line) echo "product_line_id,brand_id,name_canonical" ;;
    shade) echo "shade_id,brand_id,product_line_id,shade_name_canonical,finish,collection,release_year,status,color_name,vendor_hex,detected_hex,name_hex,created_at,updated_at,detected_finishes,finishes,review_status,merged_into_shade_id,vendor_hex_source,product_category,product_category_source,finishes_source,catalog_authority" ;;
    shade_alias) echo "shade_alias_id,shade_id,alias" ;;
    sku) echo "sku_id,brand_id,product_line_id,shade_id,product_name,size_ml,country_market,is_set,set_count,created_at" ;;
    barcode) echo "barcode_id,sku_id,gtin,barcode_type,is_primary,source,external_product_id,created_at" ;;
    finish_type) echo "finish_type_id,name,display_name,description,sort_order,family,created_at,updated_at" ;;
    finish_normalization) echo "finish_normalization_id,source_value,normalized_finish_name,created_at,updated_at" ;;
    data_source) echo "data_source_id,name,source_type,enabled,created_at" ;;
    external_product) echo "external_product_id,data_source_id,external_id,gtin,fetched_at" ;;
    shade_source_product) echo "external_product_id,shade_id,first_seen_at,last_seen_at" ;;
    bottle_eval_sample) echo "sample_id,shade_id,brand_text,shade_text,created_at" ;;
    bottle_eval_frame) echo "frame_id,sample_id,image_id,surface,frame_type,position,content_type,width,height,size_bytes,created_at" ;;
  esac
}
rows() {
  case "$1" in
    shade) echo "WHERE status <> 'user_submitted'" ;;
    shade_alias | shade_source_product) echo "WHERE shade_id IN $PUBLIC_SHADE" ;;
    sku) echo "WHERE shade_id IS NULL OR shade_id IN $PUBLIC_SHADE" ;;
    barcode) echo "WHERE sku_id IN (SELECT sku_id FROM sku WHERE shade_id IS NULL OR shade_id IN $PUBLIC_SHADE) AND to_jsonb(barcode)->>'retired_at' IS NULL" ;; # a source without the column has none
  esac
}

case "$COMMAND" in
  snapshot)
    mkdir -p "$DIR"
    script="$(mktemp)"
    trap 'rm -f "$script"' EXIT
    # One repeatable-read transaction: every file shows the same moment of the catalog.
    echo "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;" > "$script"
    for t in "${TABLES[@]}"; do
      echo "\\copy (SELECT $(columns "$t") FROM $t $(rows "$t") ORDER BY 1,2) TO '$DIR/$t.csv' WITH (FORMAT csv)" >> "$script"
    done
    echo "COMMIT;" >> "$script"
    # shellcheck disable=SC2086
    ${REPLAY_SOURCE_PSQL:-psql} -X -q -v ON_ERROR_STOP=1 -f "$script"
    wc -l "$DIR"/*.csv
    ;;
  load)
    for t in "${TABLES[@]}"; do [ -f "$DIR/$t.csv" ] || { echo "missing $DIR/$t.csv: run snapshot first" >&2; exit 1; }; done
    recreate
    {
      echo "SET client_min_messages = warning; BEGIN; SET LOCAL session_replication_role = replica;"
      echo "TRUNCATE $(IFS=,; echo "${TABLES[*]}"), image_asset CASCADE;"
      # Labels belong to a user in the source; here they are the seeded dev-bypass admin's (dev:2).
      echo "ALTER TABLE bottle_eval_sample ALTER COLUMN created_by_user_id SET DEFAULT 2;"
      echo "ALTER TABLE external_product ALTER COLUMN raw_json SET DEFAULT '{}'::jsonb;"
      for t in "${TABLES[@]}"; do
        echo "\\copy $t ($(columns "$t")) FROM '$DIR/$t.csv' WITH (FORMAT csv)"
      done
      # Frame photos are read from disk by frame id; the rows only satisfy the eval's join.
      echo "INSERT INTO image_asset (image_id, owner_type, owner_id, storage_url)
              SELECT image_id, 'user', 2, 'https://replay.invalid/frame/' || frame_id FROM bottle_eval_frame;"
      echo "SELECT setval(pg_get_serial_sequence('image_asset', 'image_id'), (SELECT max(image_id) FROM image_asset)) \\g /dev/null"
      echo "COMMIT; ANALYZE;"
    } | local_env psql -X -q -v ON_ERROR_STOP=1
    echo "$DB: $(local_env psql -X -At -c "SELECT (SELECT count(*) FROM shade) || ' shades, ' || (SELECT count(*) FROM bottle_eval_sample) || ' labelled samples'")"
    ;;
  seed) recreate ;;
  *) sed -n '2,19p' "$0"; exit 1 ;;
esac
