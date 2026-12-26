#!/bin/bash
# Installs the bridge on Raspberry Pi OS as a service that starts on boot. Run on the Pi, as your normal user.
set -euo pipefail
cd "$(dirname "$0")"
DIR="$PWD"

sudo apt-get update
sudo apt-get install -y python3-venv bluez rfkill
sudo rfkill unblock bluetooth
sudo systemctl enable --now bluetooth
sudo usermod -aG bluetooth "$USER"

python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
chmod 600 bridge-key.json

sudo tee /etc/systemd/system/thermo-bridge.service >/dev/null <<UNIT
[Unit]
Description=WT09 Bluetooth to Firestore bridge
Wants=network-online.target
After=network-online.target bluetooth.service

[Service]
User=$USER
WorkingDirectory=$DIR
ExecStart="$DIR/.venv/bin/python" -u bridge.py
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable thermo-bridge
sudo systemctl restart thermo-bridge
echo "Running. Watch it with: journalctl -u thermo-bridge -f"
