# AgentMesh Private Relay — Self-Hosting Guide (5 Minutes)

Run your own dedicated private Nostr relay for ultra-low latency (~5ms), zero public rate limits, and optional access control across 10+ machines.

## Security Model of the Private Relay

- **`--token <secret>` (or `AGENTMESH_RELAY_TOKEN`) — REQUIRED for read privacy on the public internet:** Gates every WebSocket connection on upgrade (`?token=...` or `Authorization: Bearer ...`). Without a token, anyone who can reach the relay can send a NIP-01 `REQ` and read stored encrypted events and metadata (who messaged whom and when).
- **`--allow <npub1,npub2,...>` — Publish allowlist only:** Restricts which signed keys may *publish* `EVENT`s to the relay. It does **not** restrict unauthenticated NIP-01 reads — always pair `--allow` with `--token` or bind to a private Tailscale IP when read privacy matters.
- **Built-in DoS & Retention Protections:** Rejects events > 64KB, rejects timestamps > 15 minutes in the future, prunes by server `stored_at` (not client `created_at`), and enforces client, subscription, rate, and DB size limits. Rate limits are per sender key (events) and per connection (subscriptions), with a 10x higher cap per IP, so machines behind one proxy do not block each other.

## 1. Start the Relay on Your Server

```bash
# Recommended: bind localhost:7777 behind Caddy / Cloudflare Tunnel with token + publish allowlist
AGENTMESH_RELAY_TOKEN="replace-with-random-secret" agentmesh relay \
  --host 127.0.0.1 \
  --port 7777 \
  --allow "npub1...,npub1..." \
  --retention-days 30
```

Health check:
```bash
curl http://127.0.0.1:7777/health
```

## 2. Expose Safely (`wss://` or Tailscale)

### Option A — Caddy (Automatic Free TLS in 3 lines)
`/etc/caddy/Caddyfile`:
```caddy
relay.yourdomain.com {
    reverse_proxy 127.0.0.1:7777
}
```
Reload Caddy (`sudo systemctl reload caddy`), then connect with:
`wss://relay.yourdomain.com?token=replace-with-random-secret`.

### Option B — Cloudflare Tunnel (Zero Open Ports)
```bash
cloudflared tunnel --url http://127.0.0.1:7777
```
*(Or map a permanent hostname in Cloudflare Zero Trust → Tunnels → Public Hostname → `http://127.0.0.1:7777`.)*

### Option C — Tailscale (Zero Public Internet Exposure)
Bind **strictly to your Tailscale IP** (never `0.0.0.0`, which exposes all network interfaces):
```bash
TS_IP=$(tailscale ip -4)
agentmesh relay --host "$TS_IP" --port 7777 --token "replace-with-random-secret"
```
Connect from your Tailscale machines using `ws://<tailscale-ip>:7777?token=replace-with-random-secret`.

*Note:* Invite links never include a `ws://` Tailscale address. Keep one public `wss://` relay configured for pairing, then run `agentmesh relays add` on the new machine.

## 3. Keep It Running Forever (systemd on Linux)

Create `~/.config/systemd/user/agentmesh-relay.service`:
```ini
[Unit]
Description=AgentMesh Private Nostr Relay
After=network-online.target

[Service]
Environment="AGENTMESH_RELAY_TOKEN=replace-with-random-secret"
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

```bash
# Use your private relay alongside public relays (priority first):
agentmesh relays add "wss://relay.yourdomain.com?token=replace-with-random-secret"

# Or use ONLY your private relay (100% private traffic):
agentmesh relays add "wss://relay.yourdomain.com?token=replace-with-random-secret" --only
```

*Note:* Query tokens (`?token=...`) are automatically masked in CLI output (`agentmesh relays`, `whoami`, `status`, `autopilot`) and stripped from Invite Links (`agentmesh://pair/...`) so secrets do not leak. When sharing a token-gated private relay with a new machine, run `agentmesh relays add` on that machine directly.
