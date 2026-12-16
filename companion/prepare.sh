#!/bin/bash
set -euo pipefail
umask 077
STATE="$HOME/Library/Application Support/DSH Korea"
mkdir -p "$STATE" "$HOME/DSH Workspace"
HOST="$(/usr/local/bin/tailscale ip -4 | head -1)"
if ! [[ "$HOST" =~ ^100\.([0-9]+)\.[0-9]+\.[0-9]+$ && ${BASH_REMATCH[1]} -ge 64 && ${BASH_REMATCH[1]} -le 127 ]]; then
 echo 'Mac Tailscale 연결을 확인해 주세요.' >&2;exit 1
fi
PORT=18743
SSL=/opt/homebrew/opt/openssl@3/bin/openssl
if [ ! -s "$STATE/mac.crt" ]; then
 "$SSL" req -x509 -newkey rsa:3072 -sha256 -nodes -days 3650 -subj '/CN=DSH Korea Private CA' -keyout "$STATE/root.key" -out "$STATE/root.crt" -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' 2>/dev/null
 "$SSL" req -new -newkey rsa:3072 -nodes -subj '/CN=DSH Korea' -keyout "$STATE/mac.key" -out "$STATE/mac.csr" 2>/dev/null
 printf '%s\n' "subjectAltName=IP:$HOST,IP:127.0.0.1" 'extendedKeyUsage=serverAuth' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' > "$STATE/mac.ext"
 "$SSL" x509 -req -in "$STATE/mac.csr" -CA "$STATE/root.crt" -CAkey "$STATE/root.key" -CAcreateserial -out "$STATE/mac.crt" -sha256 -days 397 -extfile "$STATE/mac.ext"
fi
"$SSL" verify -verify_ip "$HOST" -CAfile "$STATE/root.crt" "$STATE/mac.crt"
printf '%s' "$HOST" > "$STATE/host"
