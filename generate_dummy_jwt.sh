#!/bin/bash

SCRIPT_DIR=$( cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )

# load .env if present
if [ -f "$SCRIPT_DIR/.env" ]; then
  source "$SCRIPT_DIR/.env"
fi

if [ ! -z "$VITE_JWT_OVERRIDE" ]; then
    echo "VITE_JWT_OVERRIDE is aleady set via environment (or .env)" 1>&2;
    exit 1;
fi


export JWT_OVERRIDE_ISS=${JWT_OVERRIDE_ISS:-"https://dummy.example/asset-docs/"}
export JWT_OVERRIDE_AUD=${JWT_OVERRIDE_AUD:-"dummy_audience"}
export JWT_OVERRIDE_SUB=${JWT_OVERRIDE_SUB:-"dev@dummy.com"}
export JWT_OVERRIDE_NAME=${JWT_OVERRIDE_NAME:-"Dev User"}
export JWT_OVERRIDE_SECRET=${JWT_OVERRIDE_SECRET:-"thisisnotagoodsecretsopleasedonotuseit"}


IAT="$( date --utc +%s )"
EXPIRES="$(( $IAT + 30 * 86400 ))"

read -r -d '' JWT_PAYLOAD << EOF
{
    "iss": "$JWT_OVERRIDE_ISS",
    "sub": "$JWT_OVERRIDE_SUB",
    "aud": "$JWT_OVERRIDE_AUD",
    "exp": $EXPIRES,
    "iat": $IAT,
    "auth_time": $IAT,
    "email": "$JWT_OVERRIDE_SUB",
    "entitlements": [
        "asset_docs_read_user",
        "asset_docs_rw_user",
        "asset_docs_superadmin_user"
    ],
    "roles": [
        "asset_docs_read_user",
        "asset_docs_rw_user",
        "asset_docs_superadmin_user"
    ],
    "name": "$JWT_OVERRIDE_NAME",
    "given_name": "$JWT_OVERRIDE_NAME",
    "preferred_username": "$JWT_OVERRIDE_SUB",
    "nickname": "$JWT_OVERRIDE_SUB",
    "groups": []
}
EOF

# Based on: https://stackoverflow.com/questions/59002949/how-to-create-a-json-web-token-jwt-using-openssl-shell-commands

JWT_HEADER=$( echo -n '{"alg":"HS256","typ":"JWT"}' )

ENCODED_JWT_HEADER=$(echo -n "$JWT_HEADER" | base64 | sed s/\+/-/g | sed 's/\//_/g' | sed -E s/=+$//)

ENCODED_PAYLOAD=$(echo -n "$JWT_PAYLOAD" | sed 's/^ \+//' | tr -d '\n' | base64 | sed s/\+/-/g |sed 's/\//_/g' |  sed -E s/=+$// | tr -d '\n' )

HEXSECRET=$(echo -n "$JWT_OVERRIDE_SECRET" | xxd -p | paste -sd "")

HMAC_SIGNATURE=$(echo -n "${ENCODED_JWT_HEADER}.${ENCODED_PAYLOAD}" |  openssl dgst -sha256 -mac HMAC -macopt hexkey:$HEXSECRET -binary | base64  | sed s/\+/-/g | sed 's/\//_/g' | sed -E s/=+$// )

JWT="${ENCODED_JWT_HEADER}.${ENCODED_PAYLOAD}.${HMAC_SIGNATURE}"

echo "header: ${JWT_HEADER}" 1>&2;
echo "payload: ${JWT_PAYLOAD}" 1>&2;

echo "$JWT"
