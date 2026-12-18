# Planet Wars Reborn — Cloudflare Worker API

Optional serverless backend for sharing custom AI scripts, async PvP matchmaking, and PvE leaderboards using Cloudflare Workers + KV.

> Note: The frontend works completely offline out-of-the-box via `localStorage` + `COMMUNITY_DEMO_SCRIPTS` if `VITE_WORKER_API_URL` is not configured.

## 3-Command Deploy

```bash
# 1. Create a KV namespace and paste its ID into worker/wrangler.toml
npx wrangler kv namespace create PLANET_WARS_KV

# 2. Deploy the Worker
npx wrangler deploy --config worker/wrangler.toml

# 3. Point your frontend build to the deployed Worker URL
echo "VITE_WORKER_API_URL=https://planet-wars-reborn-api.<your-subdomain>.workers.dev" > .env.local
```
