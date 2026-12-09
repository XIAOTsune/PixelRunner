#!/bin/bash
set -euo pipefail

missing=''
for name in MACOS_CERT_P12_BASE64 MACOS_CERT_PASSWORD MACOS_SIGN_IDENTITY APPLE_ID APPLE_TEAM_ID APPLE_APP_PASSWORD; do
  if [ -z "${!name:-}" ]; then missing="$missing $name"; fi
done
if [ -n "$missing" ]; then
  printf '::error::macOS public release requires Apple signing and notarization secrets. Missing:%s\n' "$missing"
  exit 1
fi

signing_dir="$(mktemp -d "$RUNNER_TEMP/pixelrunner-signing.XXXXXX")"
keychain="$signing_dir/signing.keychain-db"
certificate="$signing_dir/developer-id.p12"
keychain_password="$(openssl rand -hex 24)"
trap 'rm -f -- "$certificate"' EXIT

printf '%s' "$MACOS_CERT_P12_BASE64" | /usr/bin/base64 -D > "$certificate"
security create-keychain -p "$keychain_password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$keychain_password" "$keychain"
security import "$certificate" -P "$MACOS_CERT_PASSWORD" -T /usr/bin/codesign -f pkcs12 -k "$keychain"
security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain"

identities="$(security find-identity -v -p codesigning "$keychain")"
printf '%s\n' "$identities" | awk -v identity="$MACOS_SIGN_IDENTITY" '
  /"Developer ID Application: / && ($2 == identity || substr($0, index($0, "\"") + 1, length($0) - index($0, "\"") - 1) == identity) {
    found = 1
  }
  END { exit !found }
' || { echo '::error::MACOS_SIGN_IDENTITY does not match a valid Developer ID Application identity in the imported certificate.'; exit 1; }

# The job runs on an ephemeral macOS runner. Keep the imported keychain first.
existing_keychains=()
while IFS= read -r entry; do
  if [ -n "$entry" ]; then existing_keychains+=("$entry"); fi
done < <(security list-keychains -d user | sed -E 's/^[[:space:]]*"//; s/"[[:space:]]*$//')
security list-keychains -d user -s "$keychain" ${existing_keychains[@]+"${existing_keychains[@]}"}
printf 'PIXELRUNNER_SIGN_IDENTITY=%s\n' "$MACOS_SIGN_IDENTITY" >> "$GITHUB_ENV"
