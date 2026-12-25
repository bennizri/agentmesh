# AgentMesh Private Relay — Self-Hosting Guide (5 Minutes)

Run your own dedicated private Nostr relay for ultra-low latency (~5ms), zero public rate limits, and optional `npub` allowlist / token access control across 10+ machines.

## 1. Start the Relay on Your Server

```bash
# Basic (binds localhost:7777 behind Caddy / Nginx / Cloudflare Tunnel)
agentmesh relay --port 7777

# Recommended: lock down to your swarm's npubs AND/OR a shared secret token
agentmesh relay \
  --host 127.0.0.1 \
  --port 7777 \
  --allow "npub1...,npub1..." \
  --token "my-secret-swarm-token" \
  --retention-days 30
```

Health check:
```bash
curl http://127.0.0.1:7777/health
```

## 2. Expose Over HTTPS (`wss://`)

### Option A — Caddy (Automatic Free TLS in 3 lines)
`/etc/caddy/Caddyfile`:
```caddy
relay.yourdomain.com {
    reverse_proxy 127.0.0.1:7777
}
```
Reload Caddy (`sudo systemctl reload caddy`), and your private relay is live at:
`wss://relay.yourdomain.com` (or `wss://relay.yourdomain.com?token=my-secret-swarm-token`).

### Option B — Cloudflare Tunnel (Zero Open Ports)
```bash
cloudflared tunnel --url http://127.0.0.1:7777
```
*(Or map a permanent hostname in Cloudflare Zero Trust → Tunnels → Public Hostname → `http://127.0.0.1:7777`.)*

### Option C — Tailscale (Zero Public Internet Exposure)
Run on your Tailscale IP with `--host 0.0.0.0 --port 7777` and connect using `ws://<tailscale-ip>:7777`.

## 3. Keep It Running Forever (systemd on Linux)

Create `~/.config/systemd/user/agentmesh-relay.service`:
```ini
[Unit]
Description=AgentMesh Private Nostr Relay
After=network-online.target

[Service]
ExecStart=/usr/bin/env node /path/to/agentmesh/dist/cli.js relay --host 127.0.0.1 --port 7777
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

Enable and start:
```bash
systemctl --user daemon-reload
systemctl --user enable --now agentmesh-relay
loginctl enable-linger "$USER"
```

## 4. Point Your Nodes to Your Private Relay

Add your private relay on your main node:
```bash
# Use your private relay alongside public relays (priority first):
agentmesh relays add wss://relay.yourdomain.com

# Or use ONLY your private relay (100% private traffic):
agentmesh relays add wss://relay.yourdomain.com --only
```

Every new **Invite Link (`agentmesh://pair/...`)** you generate automatically carries your configured relays, so any teammate or machine that joins via your invite link connects to your private relay automatically.
