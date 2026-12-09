#!/bin/bash
set -euo pipefail

for archive in "$@"; do
  [ -f "$archive" ] || { printf '::error::Missing macOS archive: %s\n' "$archive"; exit 1; }
  echo "Submitting $archive to Apple notarization"
  result="$(xcrun notarytool submit "$archive" \
    --apple-id "$APPLE_ID" \
    --team-id "$APPLE_TEAM_ID" \
    --password "$APPLE_APP_PASSWORD" \
    --wait --timeout 15m --output-format json)"
  printf '%s\n' "$result" | node -e '
    const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    console.log("Apple notarization " + result.id + ": " + result.status);
    if (result.status !== "Accepted") process.exitCode = 1;
  '
done
