# Near-Linear reference patterns for TrueScan's final architecture

Sources: read-only clones. `NLB/` = `ext_repos/near-linear-backend/`, `NLF/` = `ext_repos/near-linear-frontend/`. Citations are `path:lines`. Nothing in the clones was run. Everything below is to reuse as a concept and re-derive in Python, not code to copy.

## Authorization: what is the model and how does it map to TrueScan tenants?

### Takeaway
It is RBAC with an ABAC layer, scoped per workspace. A fixed, code-owned catalogue of permission keys feeds roles that admins can edit for each workspace. It also supports direct per-user grants, optional sub-scopes (team or project), and condition functions defined in code. Every check is resolved live from the database and denies by default. This is the strongest pattern to adopt.

### Cited Findings
- Attributes are global and developer-defined, never created by admins. Each one must match a real `can()` check. Each has a `scope` of workspace, team or project (`NLB/src/core/authz/attributeModel.ts:3-19`, `catalogue.ts:1-71`).
- Roles are per workspace, with a unique `{workspaceId,name}`. `attributeIds` is a live reference, so editing a role takes effect with no re-login (`roleModel.ts:3-23`). Three system roles (`admin`, `member`, `guest`) are seeded with `$setOnInsert`, so admin edits are never reset (`catalogue.ts:73-80`, `service.ts:20-46`).
- Role assignments and direct attribute assignments both carry optional `scopeTeamId` and `scopeProjectId`, plus `assignedBy` and `assignedAt` (`roleAssignmentModel.ts:4-15`, `attributeAssignmentModel.ts:4-15`).
- `getEffectiveAttributes` merges role grants and direct grants with no cache and no permissions in the token (`can.ts:30-73`). `can()` denies by default, checks scope, then runs a code-registered condition such as `issue:delete:own`, which requires the actor to be `creatorId` (`can.ts:19-28, 75-99`).
- REST routes use an `authorize(key, resolveContext)` middleware that returns 403 (`middleware.ts:5-25`). The admin router puts every route behind `requireAuth` plus one attribute (`NLB/src/modules/admin/routes.ts:39-67`).
- Admin API: role CRUD, where system roles can't be renamed or deleted but their attributes stay editable (`rolesController.ts:118-165`). It also has a read-only catalogue, per-user role and attribute grant/revoke with scope (`rolesController.ts:66-83, 200-306`), and pending-member approve/reject that never deletes anything (`membersController.ts:49-86`).
- Membership is separate from roles: `WorkspaceMembership.status` is one of active, pending, rejected or removed (`NLB/src/modules/workspaces/membershipModel.ts:10-24`). `requireActiveMembership` gates data routes (`membershipGate.ts:13-32`). Signup approval can be switched on per workspace (`settingsModel.ts:11-17`).
- Transition rules are keyed `{team, fromCategory, toCategory}`, with an optional `requiredAttribute` and `requiredFields`. With no rules, every transition is allowed (`NLB/src/modules/workflow-states/transitionRuleModel.ts:3-29`). They are enforced in a pre-write hook (`NLB/src/modules/issues/hooks.ts:215-278`).
- The admin UI lives at Settings → Admin → Roles & Permissions and Workflow Rules, hidden client-side via `requires` (`NLF/src/components/settings/nav.ts:17-18, 70-76`). The roles editor supports assignment scoped to a team (`NLF/src/app/(app)/[workspace]/settings/admin/roles/RolesView.tsx:4-7, 296-345`).

### Inferences
- Mapping to TrueScan:
  - workspace becomes `org_id` plus `org_type` (platform, brand, vendor, distributor).
  - System roles are seeded per org type: platform `super_admin`; brand `admin` and `member`; vendor `admin` and `operator`.
  - Sub-scopes become product line, batch or print job.
  - Example catalogue keys: `batch:create`, `printjob:approve`, `station:register`, `codes:export`, `audit:read`, `admin:members:manage`.
  - Cross-tenant access, where a vendor operator works on a brand's job, has no equivalent in NL. Model it as a condition function that checks a brand↔vendor engagement record, in the style of `can.ts:26-28`.
  - Print-check stations should be device principals with their own credentials, not human role holders.
- Transition rules map well to a print-job or batch lifecycle, but TrueScan's should be fixed in code, not edited by admins. Keep the `requiredAttribute` and `requiredFields` idea.
- Gaps to fix rather than copy:
  - `postUserRole` doesn't check that the target user belongs to the workspace (`rolesController.ts:227-244`).
  - Nothing stops an admin from removing the last `admin:roles:manage` grant (`rolesController.ts:118-149`).
  - `/auth/me` drops scope when it flattens permissions (`NLB/src/modules/auth/controller.ts:56-59`), so the UI check can only be more permissive than the server (`NLF/src/lib/auth/permissions.ts:7-11`).

### Gaps
- `docs/IMPLEMENTATION_PLAN.md` is cited everywhere but isn't in the clone, so the design rationale can't be verified beyond the code comments.

## Auth: hashing, tokens, cookies, sessions, invites, MFA, rate limits

### Takeaway
Sessions are mature and stored on the server: a 15-minute JWT in an httpOnly cookie, plus a rotating opaque refresh token stored only as a hash, with reuse detection. Every request checks that the session is still live, and users can see and revoke sessions per device. There is no MFA.

### Cited Findings
- bcryptjs with cost 10 (`NLB/src/modules/auth/password.ts:1-11`). Hashes live in a separate `auth_credentials` collection, never on the user record (`credentialModel.ts:3-18`). Login always runs a dummy-hash compare, so timing doesn't reveal whether an email exists (`emailPasswordAuth.ts:21-26, 127-144`).
- The access JWT is HS256 with a 15-minute life and claims `sub`, `sid` and `wsid`. The refresh token is 32 random bytes, stored as SHA-256 (`tokens.ts:5-21, 52-59`).
- Cookies are httpOnly with `SameSite=Lax` and `Secure` in production. The refresh cookie is scoped to `path=/auth` (`cookies.ts:9-44`). A Puppeteer script checks that Lax blocks a cross-site POST (`NLB/scripts/verify-samesite.mjs:1-25`).
- Each session stores `refreshTokenHash`, `previousRefreshTokenHash`, `refreshTokenFamily`, UA, IP, `deviceLabel`, `lastUsedAt` and `revokedAt`/`revokedReason`, with a TTL index on `expiresAt` (`model.ts:16-37`). Replaying the previous token revokes the whole family (`service.ts:62-116`).
- `requireAuth` checks the JWT and that the session is still active, so revocation is immediate (`middleware.ts:25-50`). Endpoints cover listing sessions, revoking one, and logout-all with an except-current option (`controller.ts:170-215`). The device label is parsed from the user agent (`deviceLabel.ts:7-36`).
- Invites use a separate hashed token with a 7-day TTL, because the invite id is visible to members (`NLB/src/modules/invites/tokenModel.ts:3-23`, `token.ts:3-12`). Accepting reuses an existing account or creates one, then assigns the role (`service.ts:31-118`). The mailer is a stub, and it doesn't log the link in production (`mailer.ts:4-37`).
- MFA, passkeys and SAML all return 501 (`controller.ts:93-108`, `routes.ts:42-46`).
- `express-rate-limit` is applied as 200 requests per 15 minutes on all of `/auth`, and 20 per 15 minutes on login and signup (`routes.ts:20-32`). The factory configures no shared store (`NLB/src/core/middleware/rateLimit.ts:7-14`).

### Inferences
- TrueScan should adopt this session design almost entirely, using argon2 or bcrypt and PyJWT. Add TOTP MFA for super admin and brand admin, since NL has none.
- With no shared store, the rate limits are almost certainly in memory per instance. Back them with Redis or Mongo if TrueScan runs more than one instance.
- Stations and consumers shouldn't use cookie sessions. Give stations device tokens and give anonymous scans IP-based limits.

### Gaps
- No password reset or email verification flow exists in either repo.

## Audit and activity

### Takeaway
NL has no real audit log. `activities` is a feed for the UI, and `sync_actions` is a replication log. Neither records who acted, from where, or the request id.

### Cited Findings
- Activity rows store `issueId`/`projectId`, `actorId`, a `type` enum (created, stateChanged and so on), `from`/`to` as readable names, and `createdAt` (`NLB/src/modules/activities/model.ts:4-36`). The server generates them by diffing changes (`issues/hooks.ts:47-139`). Clients can also write them, as long as they're attributed to themselves (`NLB/src/core/sync-engine/registry.ts:165-171`).
- `recordAction` is the only code that writes to `sync_actions`, storing `{workspaceId, syncId, modelName, modelId, action I/U/A/D/V, data, createdAt}`. It has no actor field (`recordAction.ts:5-27`, `models.ts:14-28`).
- Admin role and grant changes record nothing (`rolesController.ts`). The only trace is `assignedBy` on new assignments.

### Inferences
- For TrueScan, design a separate `audit_events` collection that is insert-only. Store actor, org, role, action key (matching the permission catalogue), target, before/after, IP, request id and session id. Revoke update and delete rights at the database user level. Optionally hash-chain the rows for tamper evidence.
- Keep a UI activity feed as a separate, lighter collection.

### Gaps
- No retention or export policy is defined in the repos.

## Sync engine: relevance to dashboards and live job counts

### Takeaway
The sync engine is a full local-first replication layer: an NDJSON bootstrap, a batched mutation endpoint, and SSE fed by Change Streams. It is far more than TrueScan needs. Three pieces carry over: atomic counters, SSE fed by Change Streams, and returning per-item rejections instead of failing the whole batch.

### Cited Findings
- Writes go through a registry. Each model has a zod schema, `authorizationFor(kind)` and before/after hooks. Ownership fields are forced to the actor (`registry.ts:34-68`, `applyTransactionBatch.ts:102-229`). A rejected item returns 200 with a `rejected` map (`transactionRejection.ts:1-37`).
- Counters use atomic `$inc`: one per-workspace `syncId` and one per-team issue number (`counters.ts:4-37`). A load test checks numbers stay unique across two instances and that SSE fans out between them (`NLB/scripts/loadtest-multi-instance.mjs:1-19, 248-259`).
- SSE subscribes to the change stream first, then replays from `since`, buffers events and de-duplicates them, with a 25-second heartbeat (`events.ts:17-104`). Change Streams need a replica set, which is checked at startup (`NLB/src/config/db.ts:12-31`, `NLB/docker/docker-compose.yml:5,16-33`).
- The entity write and `recordAction` don't share a Mongo transaction (`applyTransactionBatch.ts:139-148`). Bootstrap streams every row in the workspace to every member, with no per-row filter (`bootstrap.ts:29-38`, `invites/tokenModel.ts:5-10`).

### Inferences
- Live counts of print jobs and verifications: an SSE endpoint that watches `print_jobs` or `scan_events` for the org, or plain polling, is enough on a single Render instance.
- Use an atomic `$inc` counter for serial and batch numbering.
- Never send whole-tenant snapshots. Brand, vendor and retailer data need filtering per row and per relationship.

### Gaps
- None material.

## Ops: integrations, webhooks, jobs, deploy, config, logging, errors

### Takeaway
The operational conventions are clean and transfer easily. The hosting setup itself is AWS- and EC2-specific and doesn't.

### Cited Findings
- Env is validated by zod at boot, and the process fails fast if it's wrong (`NLB/src/config/env.ts:4-69`). This includes `TRUST_PROXY` hop count, a `COOKIE_SECURE` override and `MONGO_MAX_POOL_SIZE`=20 per instance.
- `x-request-id` is propagated or generated (`requestId.ts:10-14`) and logged by pino-http (`NLB/src/app.ts:26-35`). The Mongo URI is redacted in logs (`db.ts:85-87`).
- Errors use an `AppError` hierarchy with machine-readable codes (`NLB/src/core/errors.ts:8-54`). Responses use the envelope `{ok,data}` or `{ok:false,error:{code,message,details}}` (`response.ts:8-18`). A central handler maps zod errors to 400 and logs 5xx with the request id (`errorHandler.ts:12-50`). Shutdown is graceful (`server.ts:14-25`).
- Webhooks check an HMAC-SHA256 `X-Signature` with an optional 300-second timestamp window, using a timing-safe compare. Raw-body parsing is mounted before the JSON parser, and the endpoint is limited to 300 requests per minute (`NLB/src/modules/integrations/signature.ts:5-52`, `routes.ts:21-36`, `app.ts:44-50`). Verification is skipped if no secret is set (`signature.ts:23-25`).
- There is no job queue. Invite email runs inline in an `afterApply` hook (`invites/hooks.ts:15-36`).
- Deploys only from the `deployment` branch. PRs only typecheck and build. AWS access uses GitHub OIDC, artifacts go to S3, SSM runs the deploy, releases are symlinked with health-check rollback, and three releases are kept (`NLB/.github/workflows/deploy.yml:3-83`, `NLB/docs/DEPLOYMENT.md:12-48`). It runs on one t3.micro, and the HTTP-only mode is documented as temporary (`DEPLOYMENT.md:3-10, 52-78`).

### Inferences
- Python equivalents: pydantic-settings, middleware that sets a request-id contextvar, structlog JSON logs, and FastAPI exception handlers that produce the same envelope.
- Fail closed on webhook secrets in production.
- TrueScan's heavy work (pattern generation, code export) needs a real background worker, such as an RQ/Arq worker or a Render background worker. Don't run it inline.
- Keep the branch-gated deploy with health-check rollback. `render.yaml` already covers hosting, so skip OIDC, SSM and EC2.

### Gaps
- No CI test stage is visible in the deploy workflow. It only typechecks and builds.

## Frontend: structure, auth/session handling, onboarding, settings

### Takeaway
Next.js App Router with routes scoped to the workspace. Auth lives in one context with a single-flight refresh. The backend is reached through same-origin rewrites, and settings are grouped into Personal, Workspace and Admin with gates driven by permissions. The design docs are a forensic clone of Linear and shouldn't be reused for their values.

### Cited Findings
- `/auth`, `/api/sync`, `/admin` and `/api/invites` are rewritten to the backend, so cookies stay same-origin with no CORS (`NLF/next.config.ts:3-36`). A coarse cookie-presence guard redirects to `/login`. `/invites` is public (`NLF/src/proxy.ts:3-35`).
- `AuthContext` is the only caller of `/auth/*`. It renews silently at about 80% of the 15-minute token life, collapses concurrent refreshes into one, and retries once after a 401 (`NLF/src/lib/auth/AuthContext.tsx:4-11, 87-89, 121-146`).
- `AppEntryView` routes by state: no session, pending or rejected membership, no workspace (send to onboarding), otherwise the app (`NLF/src/app/(app)/app/AppEntryView.tsx:4-16`). The invite-accept page always collects a name and password (`invites/[token]/accept/AcceptInviteView.tsx:4-14`).
- The Members view shows pending approvals, gated by `can("admin:users:manage")` (`NLF/src/components/members/MembersView.tsx:64-83`). The Security view lists sessions with per-row revoke and log-out-others or log-out-everywhere (`settings/account/security/SecurityView.tsx:17-102`).
- `docs/DESIGN.md` is titled "Linear App Observable Clone — Forensic Master Build Prompt". It contains Linear's tokens (`NLF/docs/DESIGN.md:1, 136-235`), as does `docs/analysis/design-system.md:1-28`.

### Inferences
- For TrueScan's dashboard: a single `/me` payload with user, org, permissions and membership status. Use a permissions-gated settings sidebar with Personal, Organisation and Admin sections, and add a Security page.
- One app with role-based sections fits better than separate apps per role.
- Reuse only the structural idea of one token file and a motion/density doctrine. The TrueScan CLAUDE.md requires brand tokens to be defined fresh.

### Gaps
- None material.

## Recommendation: reuse vs. don't fit

### Takeaway
Reuse the authz and session concepts almost unchanged. Build a proper audit log and a job worker, which NL lacks. Skip the sync engine, the MCP and integrations surface, and the EC2 deploy machinery.

### Cited Findings
- (Synthesis of the sections above; see citations there.)

### Inferences
- **Reuse as concepts:**
  - permission catalogue fixed in code
  - roles editable per org, with protected system roles
  - scoped grants and direct grants
  - live, default-deny `can()` with condition functions
  - membership status kept separate from roles
  - approval and invite flows using hashed tokens
  - JWT plus rotating hashed refresh token with reuse detection
  - session list and revoke
  - `SameSite=Lax` httpOnly cookies on the same origin
  - dummy-hash login
  - env validated at boot
  - request-id logging and the error envelope
  - HMAC webhooks
  - atomic counters
  - SSE on Change Streams, if live counts need it
  - branch-gated deploys
- **Don't fit:**
  - the local-first sync engine and its whole-tenant bootstrap
  - the MCP and agent modules
  - the AWS OIDC/SSM/EC2 pipeline
  - Linear design values
  - in-memory rate limits once there's more than one instance
- **Add what NL lacks:**
  - immutable audit events
  - MFA
  - permission checks across org relationships (brand↔vendor)
  - device credentials for stations
  - a background job worker
  - writes and their logs in the same Mongo transaction
  - a guard against removing the last admin

### Gaps
- TrueScan's current roles and permissions code wasn't reviewed here (outside the stated scope), so the size of the migration from TrueScan's current auth isn't assessed.
