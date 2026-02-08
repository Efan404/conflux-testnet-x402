#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"

cleanup() {
  if [[ -n "${FACILITATOR_PID:-}" ]]; then
    kill "$FACILITATOR_PID" >/dev/null 2>&1 || true
  fi
  if [[ -n "${API_PID:-}" ]]; then
    kill "$API_PID" >/dev/null 2>&1 || true
  fi
}

trap cleanup EXIT

cd "$ROOT_DIR"

AUTH_MODE="$(node -e "require('dotenv').config(); process.stdout.write(process.env.AUTH_MODE || 'none')")"
AUTH_DOMAIN="$(node -e "require('dotenv').config(); process.stdout.write(process.env.AUTH_DOMAIN || 'test.local')")"
AUTH_EXPIRY_DAYS="$(node -e "require('dotenv').config(); process.stdout.write(process.env.AUTH_EXPIRY_DAYS || '7')")"

if [[ "$AUTH_MODE" == "domain_gate" ]]; then
  echo "AUTH_MODE=domain_gate, ensuring identity registration..."
  PAYER_ADDRESS="$(node -e "require('dotenv').config(); const {ethers}=require('ethers'); process.stdout.write(new ethers.Wallet(process.env.PAYER_PRIVATE_KEY).address)")"
  node scripts/register-identity.js "$PAYER_ADDRESS" "$AUTH_DOMAIN" "$AUTH_EXPIRY_DAYS" >/tmp/phase0-auth-register.log 2>&1 || {
    echo "❌ Failed to register identity"
    cat /tmp/phase0-auth-register.log || true
    exit 1
  }
fi

echo "Starting facilitator..."
node facilitator/server.js >/tmp/phase0-facilitator.log 2>&1 &
FACILITATOR_PID=$!

echo "Starting api-server..."
node api-server/server.js >/tmp/phase0-api.log 2>&1 &
API_PID=$!

sleep 3

echo "Running manual-pay-client..."
OUTPUT="$(node client/manual-pay-client.js 2>&1 || true)"
echo "$OUTPUT"

if echo "$OUTPUT" | grep -q "✅ Payment successful"; then
  echo "✅ All tests passed"
  exit 0
fi

echo "❌ Test flow failed"
echo "--- facilitator log ---"
cat /tmp/phase0-facilitator.log || true
echo "--- api-server log ---"
cat /tmp/phase0-api.log || true
exit 1
