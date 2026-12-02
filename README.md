# worker-cdn-r2

Cloudflare Worker that fronts a private R2 bucket as a CDN via R2 bindings (no SigV4, no presigned URLs). Public prefix
cached at the edge, HMAC-signed token enforcement for private paths.

> If your upstream is an S3-compatible bucket (Backblaze B2, Linode, DO Spaces, AWS S3, etc.), see
> [worker-cdn-s3](https://github.com/gentasumantri/worker-cdn-s3), which uses SigV4 via `aws4fetch` instead of R2
> bindings.

## How it works

- **Public prefix** (set via `PUBLIC_PATH_PREFIX`): Worker reads straight from the R2 binding, response cached at
  Cloudflare. No auth. Anyone with the URL can fetch; use unguessable keys (CUID, UUID).
- **Everything else**: HMAC-signed token enforcement. App server signs `<path>\n<exp>` with a shared `SIGNING_KEY` and
  appends `?exp=<unix>&sig=<hex>`. Worker validates before reading from R2.

`PUBLIC_PATH_PREFIX` modes:

| Value           | Behavior                                                           |
| --------------- | ------------------------------------------------------------------ |
| `<path-prefix>` | `/<path-prefix>/*` served from R2 and cached, rest requires token  |
| `*`             | every path served from R2 and cached (no token check, full public) |
| unset           | no public route, every path requires an HMAC-signed token          |

Read-only. No writes, no listing, no bucket config access through this Worker.

## Deployment

### Manual

One codebase serves many apps. Each app keeps one env file per environment (dev, stg, prod) in its own repo, outside
this Worker's folder:

```
infra/
  cdn-dev.env
  cdn-stg.env
  worker-cdn-r2/
```

`infra/cdn-stg.env`:

```bash
WORKER_NAME=app-cdn-stg
R2_BUCKET=<bucket-name>
PUBLIC_PATH_PREFIX=public
PUBLIC_CACHE_TTL=86400
```

Deploy:

```bash
cd infra/worker-cdn-r2
npm install
set -a; . ../cdn-stg.env; set +a; npm run deploy
```

`cloudflare.config.ts` reads the Worker name, the R2 bucket, and vars from the shell. `WORKER_NAME` defaults to
`worker-cdn-r2`. Each deploy replaces the binding and vars with the ones in the file: anything missing from the file is
removed from the Worker, and bindings or vars set in the dashboard are wiped. Secrets survive deploys. The env file
holds no secrets, so it can be committed.

First deploy of a new Worker with a private route needs the secret up front. Keep this file out of git and delete it
after:

```bash
# .secrets.env
SIGNING_KEY=...
```

```bash
set -a; . ../cdn-stg.env; set +a; npm run deploy -- --secrets-file .secrets.env
```

### Auto via Workers Builds

Connect the GitHub repo in **Worker > Settings > Build > Git integration**. Set the **Deploy command** to
`npx cf deploy` and add `WORKER_NAME`, `R2_BUCKET`, and the vars as build variables.

## Configuration

### 1. R2 bucket

Create a private R2 bucket. Do not enable public access; the Worker is the only path to the bucket.

```bash
npx cf r2 buckets create --name <bucket-name>
```

Or via dashboard at **R2 > Create bucket**.

### 2. R2 binding

Set `R2_BUCKET` in the env file to the bucket from step 1. It is bound as `BUCKET`, which `src/index.js` reads. Do not
add the binding in the dashboard; the next deploy wipes it.

### 3. Variables and secrets

| Type   | Name                 | Value                                                            |
| ------ | -------------------- | ---------------------------------------------------------------- |
| Var    | `PUBLIC_PATH_PREFIX` | optional, see How it works                                       |
| Var    | `PUBLIC_CACHE_TTL`   | edge cache seconds for public route (e.g. `86400`)               |
| Secret | `SIGNING_KEY`        | high-entropy string (e.g. `openssl rand -hex 32`) for HMAC token |

Vars go in the env file (see Deployment). Set the secret once with
`cf workers secrets update SIGNING_KEY --worker <worker-name> --type secret_text` or in **Worker > Settings > Variables
and Secrets**. It survives deploys.

`SIGNING_KEY` is only used when there is a private route. For full-public mode (`PUBLIC_PATH_PREFIX=*`) it can be
omitted; otherwise `cf deploy` refuses to deploy until it exists.

For local dev, put vars and the secret in `.dev.vars` (gitignored).

### 4. Custom domain

Add via **Worker > Settings > Domains & Routes > Add Custom Domain**. `cloudflare.config.ts` declares no routes, so the
domain survives deploys.

### 5. App-side token signing (private mode)

For paths not covered by `PUBLIC_PATH_PREFIX`, the app server signs the URL before returning it to the client. The
`SIGNING_KEY` must match the Worker's secret.

```ts
import { createHmac } from "node:crypto"

function signUrl(path: string, ttlSeconds = 900) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds
  const sig = createHmac("sha256", process.env.SIGNING_KEY).update(`${path}\n${exp}`).digest("hex")
  return `${process.env.CDN_BASE_URL}${path}?exp=${exp}&sig=${sig}`
}

// After authorizing the user:
const url = signUrl("/files/user123/report.pdf")
```

TTL of 5 to 15 minutes is typical. Each path gets its own token.

## Verification

```bash
# CDN public path (cached after first MISS):
curl -I https://cdn.example.com/public/avatars/<id>          # 200

# CDN private path requires valid token:
curl -I https://cdn.example.com/files/<key>                  # 403 without token
curl -I "https://cdn.example.com/files/<key>?exp=<unix>&sig=<hex>"  # 200; 403 if tampered or expired
```

## Operations

```bash
npm run dev                                         # local Worker (reads .dev.vars)
npx cf observability tail --worker <worker-name>    # tail production logs
```

## Development

```bash
npm install
npm run format    # prettier: auto-format
npm run check     # prettier: check formatting (CI)
```
