# STRANZOO — public launch gate
Status: invite-only testing beta. Do not enable search indexing or advertise an unrestricted public launch until the gates below are satisfied.

## Ready in this code
- Original responsive brand, HTTPS-compatible host routing, country selection, text chat, private match codes and synchronized tic-tac-toe.
- Session isolation, bounded queues, request/message size limits, grant-free secure token generation, origin allowlist, CSP, no embedded tracking.
- Explicit report/block, protected operator queue, priority review, temporary device restrictions, optional private beta gate.
- Beta privacy, terms, guidelines and categorized contact form. Beta reports are visible for up to 24 hours; database cleanup occurs on queue use or periodically while awake, with possible delays while asleep and provider recovery history.

## Infrastructure / operations gates
- [ ] Verify persistent encrypted PostgreSQL report/feedback storage in live beta, test backup/restore and encryption-key recovery, review retention and data transfer, confirm plan limits/availability and have an operator validate the console. Free Render compute has an ephemeral filesystem; never store reports in public GitHub.
- [ ] Confirm email delivery in both directions and establish a monitored support, privacy and abuse inbox at info@stranzoo.com; the Hostinger trial expires 18 January 2027. The contact form remains a temporary queue, not a mailbox.
- [ ] Designate the actual operator and moderation team; document response times, escalation, appeals, handling threats and suspected minors, evidence access and deletion. Check urgent reports first. Never promise unstaffed 24/7 review.
- [ ] Establish applicable age assurance; a self-declared 18+ checkbox does not establish age. Configure geographic access limits where appropriate until regional assessment is complete.
- [ ] Review privacy/online-safety/legal duties for the operator and intended countries, including data transfers, lawful bases, retention, data subject rights, complaint channels and child safety. Publish accurate notices, operator information and working contact channels after review.
- [ ] Test actual two-device connections Bahrain ↔ Bangladesh, intermittent connection and resume, private invites, duplicate messages, games, blocking, abuse reporting and moderation, accessibility and mobile layout.
- [ ] Conduct load and independent security testing: abuse flooding, bypasses, session theft, rate limits, data restoration and incident response. Verify production secrets kept out of logs and public repository.
- [ ] Establish hosting uptime/capacity targets. In-memory chat and bans are single-instance; restarts terminate sessions. Before scaling, design shared coordination and durable session coordination, granular moderator accounts and auditable moderation decisions. Database-backed 24-hour browser restrictions require a stable secret and may be evaded by clearing device cookies.
- [ ] Verify domain and brand rights as appropriate. Google Search Console and Bing ownership verified on 19 December 2026; preserve exact verification and email DNS records. Remove noindex only after go-live approval and sitemap/canonical verification.
- [ ] Defer advertisements, analytics and AI until appropriate privacy/consent controls, vendor policies, safety and commercial eligibility are verified.

## Release and rollback
1. Test source locally. Commit the verified files together to a staging branch, or upload verified Beta files to the existing test service branch. Preserve production secrets and domain DNS.
2. Run npm test. Verify build/deploy status, HTTPS and /health version. Exercise synthetic chat, invite, game, report and feedback; verify actual admin authorization. Use no real sensitive chat in test evidence.
3. If errors occur, deploy the last proven beta commit; avoid silently returning to an unsafe public launch. Preserve any real reports according to authorized retention.
4. Keep beta noindex. Use the required private random BETA_ACCESS_CODE (16+ characters) for beta chat; do not distribute it publicly. Configure strong ADMIN_TOKEN and DEVICE_SECRET privately. Share beta code only with trusted adult testers. Device bans are best effort; clearing cookies or changing devices can evade them.
5. Roll out to a limited invited cohort, staffed moderation, then public launch only when each gate above is checked by the responsible operator.
