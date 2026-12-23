# Codelearn local backend foundation

This is a dependency-free Node.js API for local development. The existing website has an optional account client; it continues to use local curriculum and practice when the API or database is unavailable. The API binds only to `127.0.0.1` and does not execute student code.

## Requirements and startup

- Node.js 20.6+ (the project was checked with Node 24).
- No npm install and no package installation are required.
- A Supabase project is not included. Until one is configured and the SQL migration is reviewed and applied, authenticated/database routes return `503 backend_not_configured`.

Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in the current PowerShell process, then start the API:

```powershell
$env:SUPABASE_URL = 'https://YOUR_PROJECT_REF.supabase.co'
$env:SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_...'
node backend/src/server.mjs
```

The listener reports `http://127.0.0.1:4174`. The bind address is hard-coded; it cannot be changed to a public interface with `PORT`. Stop it with Ctrl+C. Do not run the server as Administrator.

`backend/.env.example` contains blank placeholders only. For a future disposable test project, the server needs the project API URL and publishable key; keep them in process environment variables as above. The server does not need a database password or a service-role/secret key. A project owner may need to authenticate to the Supabase dashboard to run an approved migration; do not paste the dashboard password or database connection string into this repository. If a later approved database client needs a connection string, provide it only through that process's secret environment and remove it when the test ends. `.gitignore` excludes local `.env` files while retaining `.env.example`.

## Supabase Free development setup (not performed)

This project has no Supabase project or credentials configured. When you choose to proceed:

1. Create a disposable Supabase project using the Free plan only. If the setup flow asks you to activate billing or provide payment details, stop and do not continue.
2. Copy only that project's URL and publishable key into the current PowerShell process using the commands above. Do not use a service-role/secret key. These process-scoped values disappear when that shell closes; no credential file is needed.
3. Confirm `GET http://127.0.0.1:4174/health` reports `supabaseConfigured: true`. Do not post project keys or access/refresh tokens into chat or commit them.
4. Review `sql/migrations/001_initial_backend.sql`. It is a one-time initial migration, not idempotent, and has no down migration. Only after explicit approval, run it once against the empty disposable project in its SQL editor. Do not run against an existing/production database. Its `BEGIN`/`COMMIT` makes one execution atomic, but it does not provide a rollback after a successful commit.
5. After the migration has been approved and applied, use two disposable student accounts to test signup/login, profile ownership, progress, question attempts, finalization, workspace files and submission reads. Create an administrator membership only through a trusted project-owner procedure, then verify the admin-status route. Discard the disposable project after testing if you need to reset it.

The database migration has not been executed or applied in this environment. The migration and its database behavior still require actual PostgreSQL validation before integration.

To run tests without external services or credentials:

```powershell
node --test backend/tests/server.test.mjs
```

## Architecture

The API proxies signup, password login, refresh, and logout to Supabase Auth when configured; it does not store passwords or refresh tokens. It returns session tokens to the caller as no-store JSON, and validates access tokens with Supabase Auth before protected operations. The frontend account client stores tokens in `sessionStorage` for the current tab and clears stale sessions after failed refresh. Database requests use the same user token and the publishable key so Postgres RLS applies to user-owned records. No secret/service-role key is used by this scaffold. Answer correctness is held in the `private` schema and evaluated by an authenticated Postgres RPC; question retrieval omits answer keys.

The root website loads `api-client.js` before `script.js`. Its account panel connects signup, login, logout, session validation/refresh, profile display name and locale updates, and a read-only progress summary. Passwords are sent only during signup/login and cleared from the form immediately. Failed requests leave the local curriculum, lesson data, language, progress and practice available. The frontend does not replace local dashboard values with failed or empty network responses.

Lesson question delivery and scoring are not yet wired to the backend. The 18 modules and 80 topic placements do not have imported, validated UUID mappings in the database, and there is no database project configured. Do not connect local curriculum questions to backend records by title or guessed order. The local question bank contains answer indices in frontend JavaScript; it is preserved for offline operation. Full answer-key secrecy cannot be claimed until a reviewed curriculum import and a replacement plan for the browser-side bank are approved. The API client has wrappers for curriculum, progress, practice history and saved programs for mapped integration, but does not add a compiler or imply code questions can run.

## Database migration

Review `sql/migrations/001_initial_backend.sql` before applying it to a Supabase project. It creates relational tables, indexes, RLS policies, a new-account profile/workspace trigger, and RPCs for starting, evaluating, finalizing, and abandoning practice sessions. Published curriculum table reads are restricted to the `authenticated` database role and still require the full published course → module → lesson hierarchy. The separate Supabase Auth signup, login, refresh, and logout endpoints remain available without an existing student session. The migration does **not** seed or alter any of the existing 18 modules, 80 topic placements, lessons, questions, or translations.

The frontend originally did not have stable record IDs. `curriculum/curriculum-map.json` now holds a separate explicit mapping registry for the C course, 18 modules, and 80 topic/lesson placements. Keys are canonical English path slugs scoped by their parent module, not translations or array positions; the file also snapshots localized course/module/topic labels to detect source/translation drift. Version-5 planned UUIDs are derived deterministically from these keys, but `databaseId` remains `null` until a later approved insert verifies that the database row uses that planned ID. The mapping does not change `script.js` or copy lesson content.

Run `node backend/tools/prepare-curriculum-import.mjs --dry-run` to validate source records and report missing lesson translations, practice levels/questions, relationship mismatches, duplicate keys, and unresolved database UUIDs. Exit code `2` means validation ran but import readiness is false; `1` means structural validation failed. To create the mapping registry once, use `--init-mapping`; it refuses to overwrite an existing file. `--refresh-unlinked-mapping` is available only while every database UUID is still null. `--sync-curriculum-gap-mappings` appends only source question mappings absent from the existing registry, and refuses to write if an existing course, module, lesson, or question identity has changed. The tool has no database connection or import command; `--apply` deliberately fails. Review all dry-run warnings before designing a later importer. The migration remains unapplied.

The SQL migration has not been applied to a database in this environment. The current draft stores a passing-score snapshot on each practice session, blocks edits to curriculum involved in active sessions using shared lesson-row locks, and makes session finalization idempotent by storing its completion result. These behaviors still need PostgreSQL execution and concurrency tests in a disposable staging database before use.

## API outline

Except signup, login, and refresh, `/api/v1` routes require `Authorization: Bearer <Supabase access token>`. `/health` is public and returns configuration state, not credentials.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Local API status and Supabase configuration flag |
| POST | `/api/v1/auth/signup` | Proxy registration to Supabase Auth; returns session only if email-confirmation settings permit |
| POST | `/api/v1/auth/login` | Proxy password sign-in to Supabase Auth |
| POST | `/api/v1/auth/refresh` | Exchange a refresh token with Supabase Auth |
| POST | `/api/v1/auth/logout` | Revoke the current Supabase Auth session |
| GET | `/api/v1/session` | Validate current Supabase session |
| GET, PATCH | `/api/v1/me` | Read profile; update only display name/locale |
| GET | `/api/v1/me/progress?lessonId=<uuid>` | Read caller-owned lesson progress |
| GET | `/api/v1/me/progress/summary` | Read caller-owned course, module, lesson, level, and session progress |
| GET | `/api/v1/curriculum` | Read published course/module/lesson/level metadata for a signed-in user; excludes lesson content and answer keys |
| GET | `/api/v1/lessons/:lessonId/levels/:level/questions?locale=en` | Get localized questions/options without answer keys |
| POST | `/api/v1/practice-sessions` | Start current unlocked lesson level using a DB RPC |
| POST | `/api/v1/practice-sessions/:sessionId/attempts` | Submit option and let DB validate/evaluate it |
| POST | `/api/v1/practice-sessions/:sessionId/finalize` | Finalize a fully evaluated session; repeated requests return the stored result |
| POST | `/api/v1/practice-sessions/:sessionId/abandon` | Close the caller's active session without scoring or progression |
| GET | `/api/v1/practice-sessions/:sessionId` | Read the caller's own session status and stored completion result |
| POST | `/api/v1/practice-sessions/:sessionId/submissions` | Validate and store a bounded C submission as queued; does not execute it |
| GET | `/api/v1/submissions` | Read the caller's submission history |
| GET | `/api/v1/submissions/:id` | Read one caller-owned submission, including their submitted source |
| GET | `/api/v1/workspace` | Load the caller's workspace |
| GET, POST | `/api/v1/workspace/projects` | List/create projects in the authenticated user’s workspace |
| GET, POST | `/api/v1/workspace/projects/:projectId/files` | List/create project files (ownership is enforced by RLS) |
| PATCH, DELETE | `/api/v1/workspace/files/:fileId` | Update/delete an owned project file |
| GET, POST | `/api/v1/programs` | List metadata/create a private saved program |
| GET, PATCH, DELETE | `/api/v1/programs/:id` | Read/update/delete an owned saved program |
| GET | `/api/v1/admin/status` | Check whether the caller has an admin role |
| GET | `/api/v1/admin/curriculum` | Admin-only curriculum inspection, including drafts but excluding answer keys/test cases |
| PATCH | `/api/v1/admin/curriculum/:course\|module\|lesson/:id/status` | Admin-only publication status through a guarded SQL RPC |
| PATCH | `/api/v1/admin/content/:kind/:id/:locale` | Admin-only localized content update with version history |
| GET | `/api/v1/admin/audit` | Admin-only curriculum version history |
| GET | `/api/v1/admin/students` | Platform-admin listing with profile fields only; no email address |
| GET | `/api/v1/admin/students/:userId/progress` | Platform-admin progress inspection |

Responses use JSON. Inputs have schema-like checks, unknown fields are rejected on write routes, request bodies are capped at 128 KiB, and the local process has an in-memory request rate limit. Errors do not include SQL, upstream response bodies, tokens, or stack traces. The rate limiter is a development safeguard, not a production distributed limit.

## Authentication and authorization

Supabase Auth remains responsible for password handling, email verification, recovery, and sessions. Signup/login proxy requests contain a password transiently so the API can forward it to Supabase Auth over HTTPS; the API does not store or log it. Protected requests are validated against the Auth user endpoint, derive identity from that response, and do not accept a student ID for ownership decisions. Database table access uses the user token so RLS applies. The private answer key/test-case tables are not granted to browser roles. Admin membership must be assigned by a trusted project owner through a reviewed administrative process; students cannot self-assign roles.

Use HTTPS for any future deployed environment. This local-only API has no production deployment configuration, cookie-based authentication, CORS credentials, compiler, or remote hosting.

## Data, backup, and retention

Back up the Supabase database before applying migrations or importing curriculum data. Keep migrations and curriculum exports versioned outside the database and test a restore in staging. Define retention limits for answer attempts, source code, compiler output, and logs before production. Do not upload personal files to the project or public repositories. Supabase's current documentation says Free projects can pause after seven days of low activity and Free does not include automatic backups or point-in-time recovery; verify current plan terms before setup. Use Free only for disposable development/testing, not dependable student-data production ([project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [pricing](https://supabase.com/pricing)).

## Security decisions and known limitations

- Bound to loopback only; no inbound port configuration or public deployment.
- No Docker, WSL2, Judge0, child process, or code execution.
- Supabase is not configured; identity and DB paths are tested with mocks only.
- Account controls are integrated, but need a configured Supabase project and applied, reviewed migration to work with real accounts. Tokens are JavaScript-readable tab-scoped session storage, not httpOnly cookies; this is a local development lifecycle, not production authentication hardening.
- The frontend reads a server progress summary but does not yet update lesson dashboard counts or save the local six-level practice. The database lesson IDs are not mapped to the unchanged local curriculum.
- The frontend practice bank includes answer indices. Backend question APIs keep answers private, but offline practice exposes those indices in static JavaScript; this existing behavior prevents claiming end-to-end hidden answer protection.
- Saved-program CRUD and workspace APIs do not yet have website UI; no existing code workspace exists to connect without a separately reviewed interface. No submitted code is executed.
- The SQL has not been executed against PostgreSQL; review syntax, grants, policies, RPC behavior, and backup plan before applying.
- RLS should receive database-level positive/negative tests after staging setup.
- Course/module progress is updated when a learner starts or completes lessons, but cross-account isolation has only token-scoping unit tests until PostgreSQL/RLS tests can run.
- Admin status, curriculum inspection, translation edits, publication controls, audit history, and platform-admin student-progress reads are implemented. Admin membership must still be seeded only by a trusted project owner; there is no public enrollment route. These database policies and endpoints have static/mocked tests only until the migration is reviewed and a disposable database is approved.
- C source submissions can be queued in an authenticated active coding-question session, with a 100 KB limit and a maximum of three attempts per question. The first submission is reserved as the score-bearing attempt. The API returns `queued` and explicitly states evaluation is unavailable. A trusted compiler evaluator is not configured, so code questions cannot finish a practice level yet.
- Do not store service-role credentials in this app. If future operations truly require them, isolate server-side handling and review the need first.
- Compiler integration is postponed. Never run student source code on the developer laptop or with Node child processes.

## Future compiler path

No compiler is implemented or configured. The student submission API only stores queued source; it never runs code or claims an evaluation. A future evaluator must run in isolated infrastructure, keep hidden tests server-side, limit resources/output/requests, and update only the matching queued record through the service-role-only `record_compiler_evaluation` RPC. No service-role credential is present in the app. The Piston maintainer currently requires authorization for its public API, so it is not a generally available free dependency ([official project notice](https://github.com/engineer-man/piston)). Judge0 CE documents a free hosted plan, but card/payment requirements and current quotas have not been verified for this project ([official Judge0 CE docs](https://github.com/judge0/judge0/blob/master/docs/api/docs.md)); therefore no provider is approved as a guaranteed ₹0 option. Self-hosting would require separate execution infrastructure and must not use the personal laptop.
