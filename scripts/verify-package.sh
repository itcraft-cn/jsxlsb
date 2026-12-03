#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

echo "[smoke] packing tarball..."
TARBALL_NAME="$(npm pack --silent --pack-destination "$TMP")"
TARBALL="$TMP/$TARBALL_NAME"

if [[ ! -f "$TARBALL" ]]; then
  echo "[smoke] FAIL: tarball not created" >&2
  exit 1
fi

echo "[smoke] checking tarball contents..."
TARBALL_LISTING="$(tar -tzf "$TARBALL")"
if ! grep -q '^package/dist/jsxlsb\.js$' <<<"$TARBALL_LISTING"; then
  echo "[smoke] FAIL: package/dist/jsxlsb.js missing from tarball" >&2
  sed -n '1,40p' <<<"$TARBALL_LISTING" >&2
  exit 1
fi

echo "[smoke] installing tarball into temp project..."
cd "$TMP"
npm init -y >/dev/null 2>&1
npm install --no-audit --no-fund --loglevel=error "$TARBALL" >/dev/null

echo "[smoke] require() + write/read round-trip..."
node <<'NODE'
const fs = require('fs');
const path = require('path');

const resolved = require.resolve('jsxlsb');
if (!resolved.endsWith(path.join('dist', 'jsxlsb.js'))) {
  throw new Error(`require.resolve('jsxlsb') resolved to unexpected entry: ${resolved}`);
}
if (!fs.existsSync(resolved) || fs.statSync(resolved).size === 0) {
  throw new Error(`main entry is missing or empty: ${resolved}`);
}

const { XlsbWriter, XlsbReader, CellData } = require('jsxlsb');
if (!XlsbWriter || !XlsbReader || !CellData) {
  throw new Error('main export is incomplete');
}

const writer = XlsbWriter.builder().buffer().build();
writer.writeBatch('Sheet1', [[
  CellData.text('hello'),
  CellData.number(42),
  CellData.bool(true)
]]);
const bytes = writer.close();
if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
  throw new Error('XlsbWriter did not return a non-empty Uint8Array');
}

const reader = XlsbReader.builder().buffer(bytes).build();
const rows = reader.readRows(0, 0, 10);
reader.close();
if (rows.length !== 1 || rows[0].length !== 3) {
  throw new Error(`unexpected read result: ${rows.length} row(s)`);
}
if (rows[0][0].getTextValue() !== 'hello' || rows[0][1].getNumberValue() !== 42) {
  throw new Error('round-trip data mismatch');
}

console.log(`[smoke] OK: ${resolved} (${bytes.length} bytes)`);
NODE

echo "[smoke] package verification passed"
