---
title: Starter files.
description: Sketches of the configuration and code the rules ask for, for a coding agent to adapt. Check each against the current docs it links to.
nav: Starter files
order: 3
tags: [guidelines, agents, templates, ui/nav]
---


These are **starting points, not drop-in files**. Package APIs change, so check each one against the documentation linked under it, and adapt names to the app. Each sketch shows which rules it implements. Replace `school-app` with the app's name.

## Project layout

```text
.nvmrc                      24
package.json                scripts below; "engines": { "node": ">=24 <25" }
wrangler.jsonc              Worker, Durable Object, R2, cron, rate limits
drizzle.config.ts           dialect "sqlite", driver "durable-sqlite"
drizzle/                    generated migrations (committed)
vite.config.ts              React + the Cloudflare Vite plugin (frontend and Worker in one dev server)
openapi.json                the API contract, generated and committed (API-3)
.dibber/config.json         Dibber settings (WF-1)
specs/                      one feature spec per file (WF-2)
specs/reviews/              adversarial review findings (WF-5)
tickets/                    Dibber tickets, one Markdown file each (WF-7)
src/
  client/                   the React app (FE-1, FE-2)
  client/api.ts             typed API client (FE-3)
  client/api-types.ts       generated from openapi.json
  client/assets/            app images, imported from components (ASSET-1)
public/_headers             caching rules copied into the build output (ASSET-3)
  worker/index.ts           Hono app, auth middleware, routes, cron handler
  worker/routes/            one file per resource, defined with @hono/zod-openapi (API-2)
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
  openapi.test.ts           generated document equals the committed openapi.json
legal/                      privacy, terms, processing record, permissions, breach procedure
.dev.vars                   local secrets (git-ignored)
```

`package.json` scripts:

```json
{
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "test": "vitest run",
    "db:generate": "drizzle-kit generate",
    "api:types": "openapi-typescript openapi.json -o src/client/api-types.ts"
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

## A route defined with OpenAPI

Implements API-2, API-6, API-7, SEC-3. Docs: [@hono/zod-openapi](https://github.com/honojs/middleware/tree/main/packages/zod-openapi).

```ts
// src/worker/routes/posts.ts
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { ApiError, cursorQuery } from "./common";

const Post = z.object({
  id: z.string(),
  authorId: z.string(),
  body: z.string().max(2000),
  createdAt: z.string().openapi({ format: "date-time" }),   // ISO 8601 UTC (API-5)
}).openapi("Post");

const NewPost = z.object({ body: z.string().min(1).max(2000) }).openapi("NewPost");

const listPosts = createRoute({
  method: "get",
  path: "/api/posts",
  security: [{ session: [] }],                                // API-9
  request: { query: cursorQuery },                            // limit (max 100) + cursor (API-6)
  responses: {
    200: {
      description: "Newest posts first",
      content: { "application/json": { schema: z.object({ items: z.array(Post), nextCursor: z.string().nullable() }) } },
    },
    401: { description: "Not signed in", content: { "application/json": { schema: ApiError } } },
  },
});

const createPost = createRoute({
  method: "post",
  path: "/api/posts",
  security: [{ session: [] }],
  request: { body: { required: true, content: { "application/json": { schema: NewPost } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: Post } } },
    400: { description: "Invalid input", content: { "application/json": { schema: ApiError } } },
    401: { description: "Not signed in", content: { "application/json": { schema: ApiError } } },
    429: { description: "Too many posts", content: { "application/json": { schema: ApiError } } },
  },
});

export const posts = new OpenAPIHono<{ Bindings: Env; Variables: { actor: Actor } }>()
  .openapi(listPosts, async (c) => {
    const { limit, cursor } = c.req.valid("query");
    return c.json(await database(c.env).listFeed(c.get("actor"), { limit, cursor }), 200);
  })
  .openapi(createPost, async (c) => {
    const input = c.req.valid("json");                        // already validated against NewPost
    return c.json(await database(c.env).createPost(c.get("actor"), input), 201);
  });
```

The committed document and the test that guards it (API-3). Check that file snapshots work in the Workers test pool; if they don't, run this one test in the Node project.

```ts
// test/openapi.test.ts
import { expect, it } from "vitest";
import { app } from "../src/worker/app";

it("openapi.json matches the routes (API-3)", async () => {
  const doc = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "School app API", version: "1" },
  });
  // Update deliberately with `npx vitest run -u`, then commit openapi.json with the change.
  await expect(JSON.stringify(doc, null, 2) + "\n").toMatchFileSnapshot("../openapi.json");
});
```

## The typed frontend client

Implements FE-3. Docs: [openapi-typescript and openapi-fetch](https://openapi-ts.dev/openapi-fetch/).

```ts
// src/client/api.ts. Regenerate api-types.ts with `npm run api:types` after an API change.
import createClient from "openapi-fetch";
import type { paths } from "./api-types";

export const api = createClient<paths>({ baseUrl: "/" });   // same origin: the session cookie is sent automatically
```

```tsx
// in a component
const { data, error } = await api.POST("/api/posts", { body: { body: text } });
if (error) showError(error.error.message);                   // the one error shape (API-7)
```

## Static file caching headers

Implements ASSET-3. Vite copies `public/` into the build output, and Workers Static Assets reads `_headers` from there. Docs: [Static Assets headers](https://developers.cloudflare.com/workers/static-assets/headers/).

```text
# public/_headers
/assets/*
  Cache-Control: public, max-age=31536000, immutable

/index.html
  Cache-Control: no-cache

/
  Cache-Control: no-cache
```

## Serving an uploaded image

Implements ASSET-7. Docs: [R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).

```ts
// src/worker/routes/media.ts (excerpt; define it with createRoute like the other routes, API-2)
media.openapi(getMedia, async (c) => {
  const { id } = c.req.valid("param");
  // The domain layer checks the same permission as the post the image belongs to.
  const ref = await database(c.env).mediaForViewer(c.get("actor"), id);
  if (!ref) return c.json({ error: { code: "not_found", message: "Not found", requestId: c.get("requestId") } }, 404);

  const object = await c.env.MEDIA.get(ref.key, { onlyIf: c.req.raw.headers });
  if (!object) return c.json({ error: { code: "not_found", message: "Not found", requestId: c.get("requestId") } }, 404);

  const headers = new Headers();
  object.writeHttpMetadata(headers);          // content type stored at upload
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "private, max-age=3600");
  headers.set("x-content-type-options", "nosniff");
  // With onlyIf, R2 omits the body when the browser's copy is still current.
  return "body" in object && object.body
    ? new Response(object.body, { headers })
    : new Response(null, { status: 304, headers });
});
```

This needs a second R2 binding in `wrangler.jsonc`, `{ "binding": "MEDIA", "bucket_name": "school-app-media", "jurisdiction": "eu" }`, kept separate from `BACKUPS` so each bucket can have its own lifecycle rule.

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

## Feature spec template

Implements WF-2, WF-3. Save as `specs/<feature>.md`.

```markdown
---
title: Feature name
status: draft            # draft | in-review | approved | superseded
updated: YYYY-MM-DD
---

## Summary
Two or three sentences: what students can do, and why it matters.

## This iteration builds
Which parts are built now, e.g. "the API and data in sections API and Data;
the screens follow in the next iteration".

## Users and stories
"As a student, I can …" for each kind of user, moderators and admins included.

## Screens and flows
Every screen and the steps through it, with empty, loading and error states.

## API
Each endpoint: method, path, who may call it, request fields, response fields,
error codes. This becomes the OpenAPI document.

## Data
Each table and column: type, constraints, whose data it is, PII kind,
what erasure does, retention. Each migration, and whether it expands or contracts.

## Permissions
Who may read, create, change and delete each thing, including blocked and
suspended users, moderators and admins.

## Microsoft 365 and Teams
Graph permissions needed (delegated or application), what data they read,
whether it is stored, school approval status. "None" is a valid answer.

## Safety and abuse
How this feature could be used to hurt someone, and what stops it.

## Personal data and GDPR
What the privacy notice gains; export and erasure behaviour; anything specific
to children.

## Cost
Requests, rows and storage per active student per day; any polling, cron or
alarm; why it fits the $5 plan.

## Failure cases
Concurrent edits, retries, partial failures, deleted references, rate limits,
a deploy in the middle of a request.

## Rollout
The slices in shipping order, each usable on its own.

## Out of scope
What this feature deliberately does not do.

## Decisions
Each key decision: the options considered and why this one won.
No open questions may remain when tickets are filed.
```

## Spec review prompt

Implements WF-4, WF-5. Start the reviewer as a **new agent or session with no history** (in Claude Code, a subagent), and give it only this prompt with the feature name filled in.

```text
You are an adversarial reviewer. You have not seen how this spec was written
and you are not on its author's side. Your job is to find what will go wrong.

Read specs/FEATURE.md, the other files in specs/ that it mentions or overlaps,
and the rules at
https://raw.githubusercontent.com/neumark-family/bence-backend-guidelines/main/agent-rules.md
Read code only where the spec relies on existing behaviour.

Report every instance of:
1. Contradictions: within the spec, with other specs, or with the rules
   (cite the rule ID).
2. Security holes: missing or wrong permission checks, a student reaching
   another student's data, abuse paths, trusting the client, missing limits.
3. Data loss or corruption: races, concurrent edits, multi-step writes that
   can half-finish, migrations that drop or rewrite data, deletes without
   recovery, restores.
4. Compliance risks: personal data missing from the PII map, missing retention
   or erasure behaviour, Microsoft 365 or Teams data, children, anything the
   privacy notice would need to say but doesn't.
5. Gaps: any key decision (data model, API shape, permissions, errors, limits,
   retention, Microsoft permissions) left vague, implicit or "to be decided",
   so that whoever implements it would have to decide.

For each finding give: an ID (R1, R2, ...), a severity (blocking, should-fix
or note), the spec section, what is wrong, a concrete scenario showing why it
matters, and a suggested fix. "Blocking" means building it as written would
cause a security, data-loss, compliance or correctness problem, or leaves a key
decision to the implementer.

Write the findings to specs/reviews/FEATURE-YYYY-MM-DD.md and do not edit the
spec. If nothing is blocking, say so plainly. Do not invent findings to look
thorough.
```

## Ticket review prompt

Implements WF-11. Again a fresh agent with no history.

```text
You review Dibber tickets before anyone builds them. You have not seen how
they were written.

Read specs/FEATURE.md, the feature's tickets in tickets/ (its epic and the
tickets whose parent is that epic), the rules at
https://raw.githubusercontent.com/neumark-family/bence-backend-guidelines/main/agent-rules.md
and enough of the code to know what already exists.

For each ticket, check:
1. Size: about half a day of work for a coding agent plus human review,
   never more than one day. Propose a split for anything larger, a merge for
   anything that cannot ship on its own.
2. Buildable as written: every decision it needs is made in the ticket or the
   spec; it names the files, endpoints, tables and tests it touches; its exit
   criteria are commands that will pass; it needs no work that no ticket covers.
   Would you bet it gets built correctly on the first attempt? If not, why not?
3. Dependencies: everything it needs is in depends_on, nothing needless is,
   there are no cycles, and the order ships usable slices at a steady rate with
   main deployable after every ticket.
4. Coverage: together the tickets build everything the spec says this
   iteration builds, including tests, migrations, PII-map, privacy-notice and
   openapi.json changes.

Report each ticket as OK or list its problems with concrete fixes, then list
anything in the spec no ticket covers. Finish with the output of
`npx -y @immediately-run/dibber check`. Do not edit any file.
```
