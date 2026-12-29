# Approved Prismo developer access

The Orqa reference hub is `dev.prismoaerials.com`; the full Prismo developer lab
is `labs.prismoaerials.com`. Content is hosted in their private Sites source
repositories and served by a Worker that checks the current Forge grant on
every page, script, document and download. There is no public static directory.

Accounts use the existing Forge password/session system, including PBKDF2,
email verification, reset links, rate limits and session-generation revocation.
Hub bridges forward only allowlisted account actions to the fixed Forge API.
Cookies are host-only, Secure, HttpOnly and SameSite=Strict. Passwords and
session tokens are never stored in browser local/session storage or source.

After verification the developer requests access to a specific hub. The durable
outbox emails the configured owner, `jeremiah@midwestniceuas.com`, a link to
`/access-admin`. Only a verified Forge account for that configured email can
approve, reject or revoke. Existing partner catalog membership and publication
reviewer roles do not grant developer-site approval rights. Opening an email
link does not approve anything: changes require an authenticated same-origin
POST. Approval for one hub grants nothing on the other.

Verification and reset mail can return to the requesting hub's `/login` route;
origins are selected from a fixed site-key allowlist. Ordinary Forge partner
mail still returns to `/partners/`. Origin parameters and email recipients
cannot be supplied as arbitrary URLs or addresses by the applicant.

The new schema is additive migration `0006_developer_hub_access.sql`. The
existing production deploy applies and inspects it before deploying the email
sender and Pages API. `/api/ecosystem/v1/developer-access/readiness` checks the
schema, owner configuration and approval-email service without returning
account data. Delivery failures are persisted and retried by the existing
minute sender; the owner screen displays notification status.

Developer DNS is managed in the PrismoAerials Cloudflare zone. The DNS
workflow checks the fixed hostnames and HTTPS sign-in boundaries. Provider
verification values stay in the DNS account and Sites settings. When moving
a hub, provision the CNAME and both TXT values from Sites, refresh the
certificate status and verify anonymous denial before updating mail origins.

Public access for the Sites shell is enabled only after its server-side gate
is deployed and tested. Public visitors see signup/login; the hub itself stays
locked until approved. Forge API or email outages fail closed. Private GitHub
source permissions remain separate and are not changed by site approval.

Tests cover signup and verification return links, pending/default denial,
separate grants, owner-only decisions, CSRF rejection, revocation, session
logout, retryable mail delivery, DNS scope and existing-account compatibility.
Each hub additionally tests direct HTML/JS/JSON/download denial and checks that
the artifact has no public static fallback. No synthetic account is registered
or email sent to a real recipient by those tests.

## Domain activation

Both developer addresses use Cloudflare DNS and the same Sites projects as
before. Account verification, password reset and owner review use the fixed
origins in DEVELOPER_SITES. Standard Forge partner email continues to use
the original Forge partner page. Existing grants are keyed by site and
account. Users sign in again because session cookies are scoped to the host.

## Production password runtime compatibility

Live custom-domain signup exposed a production-only Cloudflare PBKDF2 limit:
native derivations above 100,000 rounds fail, while local workerd permits them.
Forge retains its existing PBKDF2-SHA-256 format, 32-byte salts, 32-byte derived
keys, and 600,000-round default through pinned `@noble/hashes` portable PBKDF2.
Login still uses each account's saved iteration count. Existing password hashes,
accounts, memberships, and sessions require no migration or reset.

The account test runtime now reproduces the production native limit. Regression
checks compare new hashes with Node's native PBKDF2 and authenticate pre-existing
native-format hashes (including Unicode passwords and saved iteration counts).
The production workflow installs pinned runtime dependencies before bundling.
