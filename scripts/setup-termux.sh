#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/sathwik227/auction-dashboard.git"
REPO_DIR="${HOME}/auction-dashboard"
ENV_DIR="${HOME}/.config"
ENV_FILE="${ENV_DIR}/auction-dashboard.env"
LOG_FILE="${HOME}/baanknet-sync.log"

echo "=== 1. Installing Termux packages (git, python, termux-api, curl) ==="
pkg update -y
pkg install -y git python termux-api curl

echo "=== 2. Checking BAANKNET connectivity from this phone ==="
HTTP_CODE=$(curl -sS -o /dev/null -w "%{http_code}" \
  -X POST "https://baanknet.com/api/v1/property/detail/property-filter" \
  -H "User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36" \
  -H "Content-Type: application/json" \
  -H "Referer: https://baanknet.com/" \
  -H "Origin: https://baanknet.com" \
  -d '{"search":{"stateId":32},"range":{},"sort":{"type":"mostrecent","postedSince":""},"page":1,"limit":1}' || echo "000")

echo "BAANKNET API returned HTTP ${HTTP_CODE}"
if [[ "${HTTP_CODE}" != "200" ]]; then
  echo "WARNING: BAANKNET did not return HTTP 200 right now."
  read -r -p "Continue setup anyway? (y/N): " CONT
  if [[ ! "${CONT}" =~ ^[Yy]$ ]]; then
    exit 1
  fi
fi

echo "=== 3. Setting up repository & Python virtualenv ==="
if [[ -d "${REPO_DIR}/.git" ]]; then
  git -C "${REPO_DIR}" pull --ff-only origin main
else
  git clone "${REPO_URL}" "${REPO_DIR}"
fi

cd "${REPO_DIR}"
python -m venv .venv
"${REPO_DIR}/.venv/bin/pip" install --upgrade pip
"${REPO_DIR}/.venv/bin/pip" install -r "${REPO_DIR}/scraper/requirements.txt"

chmod +x "${REPO_DIR}/scripts/run-termux-baanknet.sh" "${REPO_DIR}/scripts/setup-termux.sh"
if command -v termux-fix-shebang >/dev/null 2>&1; then
  termux-fix-shebang "${REPO_DIR}/scripts/run-termux-baanknet.sh"
fi

echo "=== 4. Configuring GitHub Push Token & optional Telegram alerts (chmod 600) ==="
read -r -s -p "Enter GITHUB_PUSH_TOKEN (fine-grained PAT with Contents: Read & Write): " GH_TOKEN
echo ""
read -r -s -p "Enter TELEGRAM_BOT_TOKEN (optional, Enter to skip): " BOT_TOKEN
echo ""
CHAT_ID=""
if [[ -n "${BOT_TOKEN}" ]]; then
  read -r -p "Enter TELEGRAM_CHAT_ID (e.g. -1001234567890): " CHAT_ID
fi

mkdir -p "${ENV_DIR}"
{
  echo "export BAANKNET_MAX_PAGES='8'"
  echo "export TELEGRAM_NOTIFY_EMPTY='false'"
  if [[ -n "${BOT_TOKEN}" ]] && [[ -n "${CHAT_ID}" ]]; then
    echo "export TELEGRAM_BOT_TOKEN='${BOT_TOKEN}'"
    echo "export TELEGRAM_CHAT_ID='${CHAT_ID}'"
  fi
} > "${ENV_FILE}"
chmod 600 "${ENV_FILE}"

if [[ -n "${GH_TOKEN}" ]]; then
  git config --local credential.helper store
  printf "https://x-access-token:%s@github.com\n" "${GH_TOKEN}" > "${HOME}/.git-credentials"
  chmod 600 "${HOME}/.git-credentials"
fi

git config --local user.name "termux-baanknet-bot"
git config --local user.email "termux-baanknet-bot@users.noreply.github.com"

echo "=== 5. Scheduling Android JobScheduler (every 12 hours, persists reboot) ==="
termux-job-scheduler --cancel --job-id 42 >/dev/null 2>&1 || true
termux-job-scheduler \
  --job-id 42 \
  --script "${REPO_DIR}/scripts/run-termux-baanknet.sh" \
  --period-ms 43200000 \
  --network any \
  --persisted true

echo ""
echo "=== Active Termux scheduled jobs ==="
termux-job-scheduler --pending || true
echo ""
echo "Setup complete! Test right now (~10-15s):"
echo "  ${REPO_DIR}/scripts/run-termux-baanknet.sh >> ${LOG_FILE} 2>&1 && tail -n 20 ${LOG_FILE}"
