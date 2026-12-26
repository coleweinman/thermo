#!/bin/zsh
# Rebuilds and redeploys the dashboard (personal Firebase account, not the work one).
cd "$(dirname "$0")/web"
npm run build && firebase deploy --only hosting,firestore:rules --project cook-monitor-757c --account coleweinman@gmail.com
