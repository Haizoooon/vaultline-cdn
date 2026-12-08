# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 1.1.x | Yes |
| 1.0.x | Security fixes only |

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Report privately via the repository's **Security → Report a vulnerability** advisory feature, or contact the maintainers directly. Include:

- Affected version/commit
- Component (backend, nginx/CDN, dashboard, container setup)
- Reproduction steps or proof of concept
- Impact assessment
- Suggested fix, if available

We aim to acknowledge reports within 5 business days and will coordinate disclosure after a fix is available. Please give us reasonable time before publishing details.

## Scope

In scope:

- Authentication, session and CSRF bypasses
- API key scope/privilege escalation
- Path traversal, arbitrary file read/write or code execution
- Private file exposure or signed URL bypass
- Stored/reflected XSS in the dashboard or error pages
- SQL injection
- Container escape or privilege escalation via the shipped Compose setup
- Upload validation bypass for executable/active content

Out of scope:

- Self-signed certificate warnings on default installations
- Missing security headers on a deliberately misconfigured reverse proxy
- Denial of service through brute force without a practical mitigation suggestion
- Vulnerabilities in unsupported dependencies outside this repository
- Social engineering of instance operators

## Hardening checklist for operators

See `docs/SECURITY.md` and `docs/OPERATIONS.md`. At minimum:

- Change bootstrap credentials and all secrets in `.env`
- Terminate TLS with a trusted certificate before public exposure
- Set `COOKIE_SECURE=true`
- Keep backups encrypted and offsite
- Do not expose the backend, PostgreSQL or Redis ports
- Review allowed upload extensions and quotas

## Credit

We are happy to credit reporters in the changelog or release notes unless you prefer to remain anonymous.
