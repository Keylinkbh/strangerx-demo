# STRANZOO 1.0.0-beta

Independent 18+ anonymous text chat and tic-tac-toe platform. This update is a testing beta, not a production-ready release.

## Run
Node 22+, no third-party dependencies. Run `npm test` then `npm start` and open http://localhost:3000.

## Render deployment
Existing repository: StrangerX-SC/strangerx-demo. Upload all files at repository root (not a nested folder). Preserve main, Render free compute plan, Singapore region, npm install build, npm start command. The service accepts HTTPS origin requests from www.stranzoo.com, stranzoo.com and strangerx-demo.onrender.com. The health endpoint is /health; existing / health check remains functional. Set ADMIN_TOKEN in Render as a strong random secret of at least 32 characters before enabling operator access; never commit the value. Open /admin and enter it to see moderation reports. No default secret is included.

## Changes from V0.4
- STRANZOO wordmark, favicon, responsive violet interface, dark/light themes.
- Country filters and optional visibility, private invite codes, eight-second long polling, reconnect grace, session expiration, message ID deduplication and room isolation.
- Server-side turn validation, synchronized reset, explicit report and block, optional evidence, feedback and protected moderation queue.
- Privacy notice, beta terms, community/safety page, contact form, security headers/allowlisted origins and basic rate limits.
- Canonical and share metadata; robots.txt and X-Robots-Tag deliberately block indexing during beta.
- No analytics, ads, AI, media uploads, or paid services added.

## Known limits and prelaunch requirements
The free service may spin down. All sessions, blocks, reports and feedback are in memory and lost on restart; the queue is not a durable moderation system. Reports expire after 24 hours and may be lost much earlier. A session ban/block can be evaded by starting a new session. Minors are not reliably excluded: age is self-declared. No E2E encryption, automated content review, around-the-clock moderation, durable evidence store, support SLA, guaranteed privacy-request response, or cross-instance synchronization. The public pages are beta disclosures, not final legal compliance. For a broad international launch, establish a real operator identity and verified support/privacy/abuse contacts, review applicable privacy and online safety responsibilities with qualified advisers, implement appropriate age assurance, durable restricted moderation, retention controls and escalation workflows, conduct load/security/mobile tests, and arrange active moderation. Recheck analytics/advertising consent and eligibility before adding any SDK. Keep noindex until these are resolved.

## Verification
npm test checks the API and static routes. It does not replace a live two-phone Bahrain/Bangladesh test or independent security review. Test state is synthetic and local.
