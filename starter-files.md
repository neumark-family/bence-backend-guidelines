---
title: Starter files.
description: Sketches of the configuration and code the rules ask for, for a coding agent to adapt. Check each against the current docs it links to.
nav: Starter files
order: 3
tags: [guidelines, agents, templates, ui/nav]
---

# Starter files

These are **starting points, not drop-in files**. Package APIs change, so check each one against the documentation linked under it, and adapt names to the app. Each sketch shows which rules it implements. Replace `school-app` with the app's name.

## Project layout

```text
.nvmrc                      24
package.json                scripts below; "engines": { "node": ">=24 <25" }
wrangler.jsonc              Worker, Durable Object, R2, cron, rate limits
drizzle.config.ts           dialect "sqlite", driver "durable-sqlite"
drizzle/                    generated migrations (committed)
src/
  worker/index.ts           Hono app, auth middleware, routes, cron handler
  worker/auth.ts            Microsoft sign-in (arctic + jose), sessions
  domain/                   plain TypeScript rules, tested under Node 24
  db/store.ts               the Store interface
  db/schema.ts              Drizzle schema
  db/pii-map.ts             classification of every column
  db/sqlite/Database.ts     the Durable Object
  db/sqlite/SqliteStore.ts  Store implemented with Drizzle
test/
  store.contract.ts         runs against any Store
  pii-map.test.ts           every column classified
  authz.test.ts             user A cannot touch user B's things
legal/                      privacy, terms, processing record, permissions, breach procedure
.dev.vars                   local secrets (git-ignored)
```

`package.json` scripts:

```json
{
  "scripts": {
    "dev": "wrangler dev",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "test": "vitest run",
    "db:generate": "drizzle-kit generate"
  }
}
```

`.gitignore` must include `node_modules/`, `.wrangler/`, `.dev.vars`, `dist/` and `exports/`.

## Wrangler configuration

Implements RT-2, DB-1, DB-2, BAK-2, SEC-7, AUTH-8. Docs: [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/), [rate limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/), [Drizzle with Durable Objects](https://orm.drizzle.team/docs/connect-cloudflare-do).

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "school-app",
  "main": "src/worker/index.ts",
  "compatibility_date": "2026-12-01",          // the day the project starts (RT-2)
  "compatibility_flags": ["nodejs_compat"],
  "observability": { "enabled": true },

  "assets": {                                  // the frontend, same origin (ARCH-5)
    "directory": "./dist/client",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/auth/*"]
  },

  "durable_objects": {
    "bindings": [{ "name": "DB", "class_name": "Database" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Database"] }],

  "r2_buckets": [
    { "binding": "BACKUPS", "bucket_name": "school-app-backups", "jurisdiction": "eu" }
  ],

  "triggers": { "crons": ["17 2 * * *"] },      // daily backup + retention (COST-4)

  "ratelimits": [
    { "name": "WRITE_LIMIT", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } },
    { "name": "AUTH_LIMIT",  "namespace_id": "1002", "simple": { "limit": 10, "period": 60 } }
  ],

  "vars": {
    "ENTRA_TENANT_ID": "00000000-0000-0000-0000-000000000000",
    "ENTRA_CLIENT_ID": "00000000-0000-0000-0000-000000000000",
    "APP_ORIGIN": "https://school-app.example.workers.dev"
  },
  // Secrets, set with `wrangler secret put`: ENTRA_CLIENT_SECRET, OPS_TOKEN

  "rules": [{ "type": "Text", "globs": ["**/*.sql"], "fallthrough": true }],

  "env": {
    "staging": {
      "name": "school-app-staging"
      // its own Durable Object namespace and bucket; only fake data (CI-9)
    }
  }
}
```

The R2 bucket is created once, in the EU: `npx wrangler r2 bucket create school-app-backups --jurisdiction eu`. Then add a lifecycle rule that deletes objects after 35 days (BAK-3).

## GitHub Actions: CI and deploy

Implements CI-2, CI-3, CI-5, RT-3. Save as `.github/workflows/ci.yml`. In GitHub: create an environment named `production` holding `CLOUDFLARE_API_TOKEN` (a token from the "Edit Cloudflare Workers" template, limited to this account) and `CLOUDFLARE_ACCOUNT_ID`. Then protect `main`, requiring the `test` check. Docs: [wrangler-action](https://github.com/cloudflare/wrangler-action).

```yaml
name: ci

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm run lint
      - run: npm test
      - run: npm audit --audit-level=high
      - run: npx wrangler deploy --dry-run --outdir dist

  deploy:
    needs: test                                   # no green tests, no deploy
    if: github.event_name == 'push' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    environment: production
    concurrency:
      group: production
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

Once there's a staging Worker, add a `deploy-staging` job (`needs: test`, `environment: staging`, `command: deploy --env staging`) and make `deploy` need it.

## The Durable Object and how the Worker reaches it

Implements DB-1 to DB-4. Docs: [SQLite in Durable Objects](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [Data location](https://developers.cloudflare.com/durable-objects/reference/data-location/).

```ts
// src/db/sqlite/Database.ts
import { DurableObject } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { migrate } from "drizzle-orm/durable-sqlite/migrator";
import migrations from "../../../drizzle/migrations";
import * as schema from "../schema";
import { SqliteStore } from "./SqliteStore";
import * as posts from "../../domain/posts";
import type { Actor, NewPost } from "../../domain/types";

export class Database extends DurableObject<Env> {
  private store: SqliteStore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const db = drizzle(ctx.storage, { schema });
    this.store = new SqliteStore(db);
    // No request runs until pending migrations are applied (DB-4).
    ctx.blockConcurrencyWhile(async () => {
      await migrate(db, migrations);
    });
  }

  // One RPC method per use case (DB-3). The domain function does the authorization check (SEC-1).
  async createPost(actor: Actor, input: NewPost) {
    return posts.create(this.store, actor, input);
  }
}
```

```ts
// src/worker/db.ts: the only way to get the database stub (DB-2, PD-5)
export function database(env: Env) {
  const eu = env.DB.jurisdiction("eu");
  return eu.get(eu.idFromName("main"));
}
```

## The Store interface

Implements ARCH-3, DB-10. Domain code sees only this. A `PostgresStore` would implement the same interface one day.

```ts
// src/db/store.ts
export interface Store {
  users: {
    byMicrosoftId(tid: string, oid: string): Promise<User | null>;
    upsertFromLogin(input: LoginProfile): Promise<User>;
  };
  posts: {
    create(row: PostRow): Promise<void>;
    feed(opts: { before?: number; limit: number }): Promise<PostRow[]>; // always limited (DB-11)
  };
  privacy: {
    exportUser(userId: string): Promise<Record<string, unknown[]>>;    // DSR-1
    eraseUser(userId: string): Promise<void>;
  };
}
```

## The PII map and its test

Implements PD-2, DSR-1, DSR-2.

```ts
// src/db/pii-map.ts
export type Kind = "none" | "identifier" | "contact" | "profile" | "content" | "technical";
export type OnErase = "delete-row" | "anonymize" | "keep";

export interface TableEntry {
  subjects: string[];                  // columns holding a user ID
  onErase: OnErase;
  retention: string;                   // shown in the retention schedule
  keepReason?: string;                 // required when onErase is "keep"
  columns: Record<string, Kind>;       // every column, by database name
}

export const piiMap = {
  users: {
    subjects: ["id"], onErase: "delete-row", retention: "until erased, or 12 months without sign-in",
    columns: { id: "identifier", tenant_id: "none", object_id: "identifier",
               display_name: "profile", created_at: "none", last_seen_at: "technical" },
  },
  posts: {
    subjects: ["author_id"], onErase: "delete-row", retention: "until deleted by author or erased",
    columns: { id: "none", author_id: "identifier", body: "content", created_at: "none" },
  },
  reports: {
    subjects: ["reporter_id", "reported_user_id"], onErase: "anonymize", retention: "180 days",
    columns: { id: "none", reporter_id: "identifier", reported_user_id: "identifier",
               post_id: "none", reason: "content", created_at: "none" },
  },
} satisfies Record<string, TableEntry>;
```

```ts
// test/pii-map.test.ts
import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName, isTable } from "drizzle-orm";
import * as schema from "../src/db/schema";
import { piiMap } from "../src/db/pii-map";

const tables = Object.values(schema).filter(isTable);

describe("PII map (PD-2)", () => {
  it("classifies every column of every table", () => {
    for (const table of tables) {
      const name = getTableName(table);
      const entry = (piiMap as Record<string, { columns: Record<string, string> }>)[name];
      expect(entry, `table ${name} missing from pii-map`).toBeDefined();
      for (const col of Object.values(getTableColumns(table))) {
        expect(entry.columns[col.name], `${name}.${col.name} unclassified`).toBeDefined();
      }
    }
  });
});
```

## Microsoft sign-in

Implements AUTH-1 to AUTH-5. Docs: [Microsoft identity platform: OpenID Connect](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc), [arctic: Microsoft Entra ID](https://arcticjs.dev/providers/microsoft-entra-id), [jose](https://github.com/panva/jose).

The shape of the callback, without the cookie and session plumbing:

```ts
// src/worker/auth.ts (excerpt)
import { MicrosoftEntraId } from "arctic";
import { createRemoteJWKSet, jwtVerify } from "jose";

export function entra(env: Env) {
  return new MicrosoftEntraId(
    env.ENTRA_TENANT_ID, env.ENTRA_CLIENT_ID, env.ENTRA_CLIENT_SECRET,
    `${env.APP_ORIGIN}/auth/callback`,
  );
}

export async function verifyIdToken(env: Env, idToken: string, nonce: string) {
  const jwks = createRemoteJWKSet(
    new URL(`https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/discovery/v2.0/keys`),
  );
  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: `https://login.microsoftonline.com/${env.ENTRA_TENANT_ID}/v2.0`,
    audience: env.ENTRA_CLIENT_ID,
  });
  if (payload.tid !== env.ENTRA_TENANT_ID) throw new Error("wrong tenant");   // AUTH-3
  if (payload.nonce !== nonce) throw new Error("nonce mismatch");
  return { tid: String(payload.tid), oid: String(payload.oid), name: String(payload.name ?? "") };
}
```

The callback then upserts the user by (`tid`, `oid`) (AUTH-4) and creates the session (AUTH-5).

## Privacy notice outline

Implements PD-8. Write it in short, plain sentences, then have a 13-year-old and the school's data protection officer read it.

1. **Who runs this app** and how to contact us (one email address).
2. **Who is responsible for your data**: the controller agreed with the school.
3. **What we collect**: your Microsoft account ID and name (from school sign-in); what you post, react to and report; when you last signed in. Generated from the PII map.
4. **What we don't collect**: passwords, location, contacts, tracking or advertising data.
5. **Why**: to run the app for students at the school. The legal basis agreed with the school.
6. **What we read from Teams**, if anything, in plain words, from `legal/microsoft-permissions.md`.
7. **Who else handles it**: Cloudflare (hosting, data stored in the EU) and Microsoft (sign-in and Teams, under the school's agreement). Nobody else; never sold or used for ads.
8. **How long we keep it**: from the retention schedule, including backups (35 days) and inactive accounts (12 months).
9. **Your rights**: see, download, correct or delete your data, and complain to the data protection authority (NAIH in Hungary). How to ask, and that we answer within a month.
10. **Cookies**: one cookie that keeps you signed in. No others.
11. **Changes to this notice**, and the date it was last updated.
