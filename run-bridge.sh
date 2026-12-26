#!/bin/zsh
# Streams the WT09 to https://cook-monitor-757c.web.app. Keeps the Mac awake while running; Ctrl-C to stop.
cd "$(dirname "$0")"
exec caffeinate -i .venv/bin/python -u bridge.py
