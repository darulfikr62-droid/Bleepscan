# BLEEPSCAN on AWS (PRD §10)

The compose file in `deploy/docker-compose.yml` is the reference topology; on AWS each service maps to its own instance/task as below. Kubernetes/EKS is explicitly **deferred** (PRD §10.2) — it must never be treated as a replacement for protocol-level recovery.

## 1. Mapping

| Component | AWS service | Notes |
|---|---|---|
| BLEEP validators / full nodes | EC2 (existing BLEEP ops) | Out of BLEEPSCAN scope; BLEEPSCAN only consumes the public read RPC |
| Public BLEEP RPC | Dedicated EC2, port 8545 | Security group: 443/8545 from explorer workers only + public read if intended |
| BLEEP indexer worker | EC2 (t3.small) or ECS task | `node apps/explorer/dist/bin/bleep-indexer.js` — separate process/instance (PRD §10.1) |
| Sepolia indexer worker | EC2 or ECS task | Separate worker; outbound HTTPS to a Sepolia RPC provider only |
| Correlator | EC2 or ECS task | Separate worker; reads DB + both upstreams |
| Explorer API | EC2 / ECS behind ALB | `API_HOST=0.0.0.0`, ALB terminates TLS |
| Database | **Amazon RDS PostgreSQL** | `DATABASE_URL=postgres://…`; automated backups + multi-AZ for release |
| Frontend | AWS hosting (Amplify/EC2) or CloudFront + S3 static export | Set `API_ORIGIN` so `/api/*` rewrites reach the ALB |
| Monitoring | CloudWatch | Ship the JSON logs (already structured) via CloudWatch agent; alarm on `indexer_state.consecutive_failures >= 5` and API 5xx rate |
| Secrets | AWS Secrets Manager | `DATABASE_URL`, Sepolia RPC key — injected as env at task start; never committed |

## 2. Network isolation

- VPC with private subnets for workers + RDS; public ALB only for API/web.
- Security groups: workers → RDS (5432) from worker SG only; workers → node RPC from node SG only; ALB → API (4010).
- No SSH exposure beyond a bastion; no administrative interfaces published (PRD §11).

## 3. Deployment steps

```bash
# 1. Build once
npm ci && npm run typecheck && npm test
npm run build -w bleepscan-web

# 2. Database (first run only — schema is idempotent, applied at startup)
export DATABASE_URL=postgres://bleepscan:…@bleepscan-db.xxxx.eu-west-1.rds.amazonaws.com/bleepscan

# 3. Workers (each as its own systemd unit / ECS task)
BLEEP_RPC_URL=https://rpc.bleepecosystem.com   node apps/explorer/dist/bin/bleep-indexer.js
SEPOLIA_RPC_URL=https://sepolia.example/rpc    node apps/explorer/dist/bin/sepolia-indexer.js
BLEEP_CONNECT_CONTRACT=0x…                     node apps/explorer/dist/bin/correlator.js

# 4. API + web
node apps/explorer/dist/bin/api.js             # :4010
API_ORIGIN=http://explorer-api.internal:4010   npm run start -w bleepscan-web
```

Systemd unit template and compose file: `deploy/`.

## 4. Operations

- **Health:** `GET /api/health` (also scraped by CloudWatch/ALB checks) — per-worker `last_success_at`, `last_error`, `consecutive_failures`.
- **Backups:** RDS automated backups (35-day retention) + nightly snapshot before releases; SQLite deployments must snapshot `data/`.
- **Recovery:** any worker can die at any time — restart it; it resumes from `indexer_state.checkpoint`. No coordination with consensus required (PRD §14).
- **Scaling:** indexer is I/O-bound and single-writer per upstream by design (ordering guarantee). Scale API horizontally behind the ALB; the SSE feed is per-instance (add Redis pub/sub only when multi-instance live sync is required).
- **Costs:** one t3.small-class instance per worker group keeps baseline spend low; RDS is the fixed cost.

## 5. Environments

| Env | BLEEP upstream | Sepolia upstream | DB |
|---|---|---|---|
| local demo | bundled simulator (`auto`) | fixture feed (`auto`) | SQLite |
| testnet release | BLEEP Genesis Testnet RPC | Sepolia RPC + verified `BleepFulfill` address | RDS PostgreSQL |
