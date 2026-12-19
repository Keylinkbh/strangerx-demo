# STRANZOO 1.2.0-beta

Independent 18+ anonymous text chat and tic-tac-toe platform. This update is a testing beta, not a production-ready release.

## Run
Node 22+. Run `npm ci`, `npm test`, then `npm start` and open http://localhost:3000.

## Render deployment
Existing repository: Keylinkbh/strangerx-demo. Upload all files at repository root (not a nested folder). Preserve main, Render free compute plan, Singapore region, npm install build, npm start command. The service accepts HTTPS origin requests from www.stranzoo.com, stranzoo.com and strangerx-demo.onrender.com. The health endpoint is /health; existing / health check remains functional. Set ADMIN_TOKEN in Render as a strong random secret of at least 32 characters before enabling operator access; never commit the value. Open /admin and enter it to see moderation reports. No default secret is included.

## Changes from V0.4
- STRANZOO wordmark, favicon, responsive violet interface, dark/light themes.
- Country filters and optional visibility, private invite codes, eight-second long polling, reconnect grace, session expiration, message ID deduplication and room isolation.
- Server-side turn validation, synchronized reset, explicit report and block, optional evidence, feedback and protected moderation queue.
- Privacy notice, beta terms, community/safety page, contact form, security headers/allowlisted origins and basic rate limits.
- Canonical and share metadata; robots.txt and X-Robots-Tag deliberately block indexing during beta.
- No analytics, ads, AI, media uploads, or paid services added.

## Known limits and prelaunch requirements
The free service may spin down. Chat sessions and blocks remain in memory and are lost on restart. With DATABASE_URL and REPORT_ENCRYPTION_KEY configured, submitted reports and feedback survive application restarts in the dedicated encrypted database. Without those settings the default queue remains volatile. Reports expire from the moderation queue after 24 hours; physical deletion runs on queue access and every six hours while the app is awake, and provider recovery history may retain data temporarily. A session ban/block can be evaded by starting a new session. Minors are not reliably excluded: age is self-declared. No E2E encryption, automated content review, around-the-clock moderation, guaranteed backup/restore, support SLA, guaranteed privacy-request response, or cross-instance synchronization. The public pages are beta disclosures, not final legal compliance. For a broad international launch, establish a real operator identity and verified support/privacy/abuse contacts, review applicable privacy and online safety responsibilities with qualified advisers, implement appropriate age assurance, durable restricted moderation, retention controls and escalation workflows, conduct load/security/mobile tests, and arrange active moderation. Recheck analytics/advertising consent and eligibility before adding any SDK. Keep noindex until these are resolved.

## Verification
npm test checks the API and static routes. It does not replace a live two-phone Bahrain/Bangladesh test or independent security review. Test state is synthetic and local.

## V1.2 database configuration

- Use a separate Neon project with the SQL migration in moderation-schema.sql, tested on a separate branch first. The database owner applies schema migrations. Use a restricted runtime role with only USAGE on the moderation schema and SELECT/INSERT/UPDATE/DELETE on its table, not an admin account.
- Set DATABASE_URL (pooled Neon URL) and REPORT_ENCRYPTION_KEY (32 cryptographically random bytes encoded as 64 hex characters) only in Render secret environment variables. Verified TLS plus AES-256-GCM encrypts report/feedback details. Do not commit, log, regenerate or lose these secrets; key loss makes reports unreadable. Maintain controlled recovery of the encryption key and test a restore before launch.
- No ordinary chat history is persisted. The queue retains submitted reports and feedback, including up to 12 voluntarily included chat messages. Status changes use conditional SQL updates, queue capacity is bounded, and expired reports are hidden. The existing session and game logic does not contact the database.
- A disconnected/full database returns a failure for report/feedback rather than falsely confirming submission; the user is still blocked in the current session. The app does not silently fall back to volatile storage when configured for Postgres.
- Test with npm test; postgres-integration.js is an optional integration test strictly for a separate Neon test branch with DATABASE_URL, REPORT_ENCRYPTION_KEY and TEST_BRANCH_HOST supplied privately. Never run tests on real chat evidence. The free plan has limited compute, egress, storage and recovery; review quota and safety before opening to the public.

## V1.1 safety changes
- Report store supports a local SQLite file through REPORT_STORE_PATH (absolute path to a private **persistent disk** directory). Default is the original volatile in-memory queue; file-backed storage does not mean a free Render filesystem survives restarts. On a persistent volume, reports and review status survive app restarts. The beta queue has a 24-hour visibility window. Use backups, restricted permissions and provider encryption/retention controls before production.
- Optional BETA_ACCESS_CODE (16+ random characters) limits new chat joins. Contact feedback remains available separately with a feedback-only session. Do not disclose the code publicly. The existing free site does not enable this until configured.
- First-party signed 24-hour device cookie, rate limits and a best-effort temporary device block. DEVICE_SECRET may be configured as a random secret at least 32 characters; otherwise signing key is random on each restart. Device bans remain in memory and cannot prevent determined evasion.
- Priority sorting of threat and suspected-minor reports, review status and time, moderation queue storage indicator, categories for contact feedback.
- The public support address is info@stranzoo.com (Hostinger). The temporary feedback form does not send email. Verify delivery in both directions and continued mailbox availability; no analytics, advertising or age-verification provider is configured.
