# Malicious fixtures

Hostile inputs for `e2e/malicious.spec.ts` (security audit, see `docs/SECURITY_AUDIT.md`). Each
file tries script injection (`<script>`, event-handler attributes, `javascript:` URLs),
prototype pollution (`__proto__` / `constructor.prototype` keys) or numeric overflow (timestamps
of 999,999 hours, `1e308`). The app must load them as plain text, clamp the numbers and never run
anything. They are test data only; nothing here is ever served by the app.
