import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, ExternalLink, ShieldCheck, Terminal } from 'lucide-react';
import { api } from '../lib/api';
import { copyText } from '../lib/format';
import { PageHeader } from '../components/ui';

function CodeBlock({ children }: { children: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="code-block">
      <button
        className="copy-btn"
        onClick={async () => {
          if (await copyText(children)) {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          }
        }}
      >
        {copied ? t('Copied') : t('Copy')}
      </button>
      {children}
    </div>
  );
}

function Endpoint({ method, path, description }: { method: 'get' | 'post' | 'patch' | 'delete'; path: string; description: string }) {
  return (
    <div className="endpoint">
      <span className={`method ${method}`}>{method.toUpperCase()}</span>
      <span className="path">{path}</span>
      <span className="desc">{description}</span>
    </div>
  );
}

export function DocsPage() {
  const { t } = useTranslation();
  const { data: site } = useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 5 * 60_000 });
  const origin = window.location.origin;
  const apiBase = `${origin}/api/v1`;
  const cdnBase = site?.publicBaseUrl ?? 'https://cdn.example.com';

  return (
    <div className="page-fade">
      <PageHeader
        title={t('API Documentation')}
        subtitle={t('REST API for uploads, file management, statistics and automation. All examples use your current instance.')}
        actions={
          <a className="btn btn-sm" href={`${apiBase}/files`} target="_blank" rel="noreferrer">
            <Terminal /> {t('Test API')}
          </a>
        }
      />

      <div className="notice" style={{ marginBottom: 20 }}>
        <ShieldCheck />
        <span>
          {t('API documentation is provided in English. The dashboard and setup are fully localized.')}
        </span>
      </div>

      <div className="docs-grid">
        <nav className="docs-nav">
          <a href="#grundlagen">{t('Basics')}</a>
          <a href="#auth">{t('Authentication')}</a>
          <a href="#upload">{t('Upload')}</a>
          <a href="#dateien">{t('Files')}</a>
          <a href="#ordner">{t('Folders')}</a>
          <a href="#statistiken">{t('Statistics')}</a>
          <a href="#verwaltung">{t('Administration')}</a>
          <a href="#fehler">{t('Errors & Limits')}</a>
          <a href="#cdn">{t('CDN URLs')}</a>
          <a href="#architektur">{t('Origin vs. Edge')}</a>
        </nav>

        <div>
          <section className="doc-section" id="grundlagen">
            <h2>Basics</h2>
            <p>
              All API endpoints live under <code>{apiBase}</code>. Responses are JSON; uploads use
              <code> multipart/form-data</code>. Timestamps are returned as ISO-8601 in UTC, sizes in bytes.
            </p>
            <div className="notice">
              <ShieldCheck />
              <span>
                API keys are shown only once and stored as an HMAC hash. A key can have multiple scopes and can be revoked at any
                time. Create a separate key for each application.
              </span>
            </div>
            <h3>Scopes</h3>
            <ul>
              <li><code>files:read</code> – metadata, downloads, and private files from the origin</li>
              <li><code>files:write</code> – upload, rename, move, change cache TTL</li>
              <li><code>files:delete</code> – delete files</li>
              <li><code>folders:write</code> – create, move, delete folders</li>
              <li><code>stats:read</code> – statistics endpoints</li>
              <li><code>admin</code> – users, settings, and all API keys (admin role only)</li>
            </ul>
          </section>

          <section className="doc-section" id="auth">
            <h2>Authentication</h2>
            <p>API keys are passed as a bearer token or through the <code>X-API-Key</code> header.</p>
            <CodeBlock>{`curl ${apiBase}/files \\
  -H "Authorization: Bearer cdn_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx"`}</CodeBlock>
            <p>
              The dashboard uses HttpOnly session cookies instead. Write requests made with cookies additionally require the
              CSRF token from the <code>cdn_csrf</code> cookie in the <code>X-CSRF-Token</code> header. For integrations, API keys
              are the recommended approach.
            </p>
          </section>

          <section className="doc-section" id="upload">
            <h2>Upload</h2>
            <Endpoint method="post" path="/files" description="Upload one or more files" />
            <p>Fields in the multipart request:</p>
            <ul>
              <li><code>file</code> – one or more files (repeated field)</li>
              <li><code>folderId</code> – optional folder UUID; without it the file is placed in the root</li>
              <li><code>folderPath</code> – alternatively a path such as <code>images/logos</code></li>
              <li><code>isPublic</code> – <code>true</code> or <code>false</code>; defaults to the configured setting</li>
              <li><code>cacheTtl</code> – optional TTL in seconds (0–31536000)</li>
              <li><code>overwrite</code> – <code>true</code> to replace an existing file at the same path</li>
            </ul>
            <CodeBlock>{`curl -X POST ${apiBase}/files \\
  -H "Authorization: Bearer $CDN_API_KEY" \\
  -F "file=@./logo.png" \\
  -F "folderPath=images" \\
  -F "isPublic=true" \\
  -F "cacheTtl=86400"`}</CodeBlock>
            <p>Response (201):</p>
            <CodeBlock>{`{
  "files": [
    {
      "id": "c0f1…",
      "name": "logo.png",
      "path": "images/logo.png",
      "url": "${cdnBase}/images/logo.png",
      "mimeType": "image/png",
      "size": 184320,
      "isPublic": true,
      "checksum": "9f2c…",
      "createdAt": "2026-01-12T09:41:12.000Z"
    }
  ],
  "errors": [],
  "uploaded": 1
}`}</CodeBlock>
            <p>
              Multiple files can be transferred in a single request. On partial failures the response returns <code>errors</code> per
              file; successful uploads are kept. The maximum file size and file count come from the settings.
            </p>
          </section>

          <section className="doc-section" id="dateien">
            <h2>Files</h2>
            <Endpoint method="get" path="/files" description="List & search" />
            <p>
              Query parameters: <code>folderId</code>, <code>q</code>, <code>type</code> (image, video, audio, document, archive, font,
              other), <code>sort</code> (name, size, created_at, updated_at), <code>order</code> (asc, desc), <code>limit</code>,
              <code>offset</code>.
            </p>
            <Endpoint method="get" path="/files/:id" description="Metadata for a single file" />
            <Endpoint method="patch" path="/files/:id" description="Rename, move, change TTL/privacy" />
            <Endpoint method="delete" path="/files/:id" description="Delete a file" />
            <Endpoint method="post" path="/files/:id/purge" description="Invalidate cache & derived variants" />
            <Endpoint method="get" path="/files/:id/download" description="Download the original" />
            <Endpoint method="get" path="/files/:id/preview" description="Inline preview with range support" />
            <CodeBlock>{`# Rename a file and make it private
curl -X PATCH ${apiBase}/files/8c1e… \\
  -H "Authorization: Bearer $CDN_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"logo-dark.png","isPublic":false,"cacheTtl":300}'`}</CodeBlock>
            <p>
              A rename changes the public path. To keep URLs stable, retain the file name. In the dashboard, private files
              automatically receive signed URLs with an expiry time.
            </p>
          </section>

          <section className="doc-section" id="ordner">
            <h2>Folders</h2>
            <Endpoint method="get" path="/folders" description="All folders (flat list)" />
            <Endpoint method="post" path="/folders" description="Create a folder" />
            <Endpoint method="patch" path="/folders/:id" description="Rename or move" />
            <Endpoint method="delete" path="/folders/:id?recursive=true" description="Delete a folder" />
            <CodeBlock>{`curl -X POST ${apiBase}/folders \\
  -H "Authorization: Bearer $CDN_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"banner","parentId":null}'`}</CodeBlock>
            <p>
              Folder names are used as URL path segments. Letters, digits, spaces, dots, and hyphens are allowed;
              <code>/</code>, <code>\\</code>, and leading <code>.</code> or <code>_</code> are reserved.
            </p>
          </section>

          <section className="doc-section" id="statistiken">
            <h2>Statistics</h2>
            <Endpoint method="get" path="/stats/overview" description="Dashboard metrics, top files, recent uploads" />
            <Endpoint method="get" path="/stats/traffic?range=24h" description="Time series: 24h, 7d, 30d" />
            <Endpoint method="get" path="/stats/top?days=7&limit=10" description="Most requested files" />
            <p>
              The values come from the nginx access logs. Ingest runs every two seconds and aggregates hourly as well as per file
              and day. Only real requests are counted — 404 hits are included in the overall statistics but not in the
              per-file ranking.
            </p>
          </section>

          <section className="doc-section" id="verwaltung">
            <h2>Administration</h2>
            <Endpoint method="get" path="/users" description="Users (admin only)" />
            <Endpoint method="post" path="/users" description="Create a user (admin only)" />
            <Endpoint method="get" path="/api-keys" description="Your own keys (session required)" />
            <Endpoint method="post" path="/api-keys" description="Create a key; the response contains the plaintext secret" />
            <Endpoint method="get" path="/settings" description="Settings & system info (admin only)" />
            <Endpoint method="patch" path="/settings" description="Partially update settings" />
            <Endpoint method="get" path="/audit" description="Activity log" />
            <p>
              User and API key management is deliberately restricted to dashboard sessions. An API key therefore cannot create
              further keys or users.
            </p>
          </section>

          <section className="doc-section" id="fehler">
            <h2>Errors & Rate Limits</h2>
            <p>Errors always share the same shape:</p>
            <CodeBlock>{`{
  "error": {
    "code": "conflict",
    "message": "\\"logo.png\\" already exists.",
    "details": { "path": "images/logo.png" }
  }
}`}</CodeBlock>
            <p>
              Key codes: <code>validation_error</code> (400), <code>unauthorized</code> (401), <code>forbidden</code> (403),
              <code>not_found</code> (404), <code>conflict</code> (409), <code>too_large</code> (413), <code>rate_limited</code> (429),
              <code>quota_exceeded</code> (507).
            </p>
            <p>
              Each API key has a rate limit per minute (key-specific or global). Responses include
              <code> RateLimit-Limit</code>, <code>RateLimit-Remaining</code> and <code>RateLimit-Reset</code>. When the limit is
              exceeded, the API returns <code>429</code> with <code>Retry-After</code>.
            </p>
            <CodeBlock>{`# Idempotent upload: replace an existing file
curl -X POST ${apiBase}/files \\
  -H "Authorization: Bearer $CDN_API_KEY" \\
  -F "file=@./app.js" \\
  -F "overwrite=true"`}</CodeBlock>
          </section>

          <section className="doc-section" id="cdn">
            <h2>CDN URLs</h2>
            <p>
              Public files are directly reachable at <code>{cdnBase}/&lt;path&gt;</code>. The origin serves ETag,
              Last-Modified, range requests, gzip/brotli, and — for images with generated variants — AVIF/WebP via
              <code> Accept</code> negotiation.
            </p>
            <CodeBlock>{`# Public file
curl -I ${cdnBase}/images/logo.png

# Range request for video seeking
curl -H "Range: bytes=0-1048575" ${cdnBase}/videos/intro.mp4 -o part.bin

# Request the AVIF variant (if generated on upload)
curl -H "Accept: image/avif,image/webp,*/*" ${cdnBase}/images/logo.png -o logo.avif`}</CodeBlock>
            <h3>Private files</h3>
            <p>
              Private files require a signed URL. The dashboard generates them automatically; the signature binds the path and
              expiry time:
            </p>
            <CodeBlock>{`${cdnBase}/intern/report.pdf?exp=1783000000&sig=base64url-hmac`}</CodeBlock>
            <p>
              Alternatively, for private files the origin accepts an API key with <code>files:read</code> in the
              <code> Authorization</code> header or a valid dashboard session.
            </p>
          </section>

          <section className="doc-section" id="architektur">
            <h2>Origin vs. Edge</h2>
            <p>
              This installation is a <strong>high-performance origin server</strong> with CDN capabilities (HTTP caching, HTTP/2/3,
              Brotli, range, signing, hotlink protection). A <em>distributed</em> CDN with multiple PoPs only emerges through
              additional locations and global control. Transparently:
            </p>
            <ul>
              <li><strong>Implemented locally:</strong> cache headers, ETag/Last-Modified, gzip/brotli, HTTP/2 + HTTP/3 at the origin, range, AVIF/WebP variants, signed URLs, hotlink protection, CORS, TLS.</li>
              <li><strong>Not implemented locally:</strong> a global anycast routing layer, multi-PoP replication, central edge purge across regions, load balancing between locations, network-level DDoS mitigation.</li>
              <li><strong>Extensible:</strong> to build a real network, run multiple instances behind DNS/anycast and distribute files via rsync/S3 replication; the API remains independent per origin.</li>
            </ul>
            <div className="notice">
              <ExternalLink />
              <span>
                A "purge" invalidates the derived variants and the modification date at the origin. Browser caches that have
                already been served can only be invalidated via TTL or a URL change — that is the case for any CDN without
                central edge access.
              </span>
            </div>
          </section>

          <div className="row" style={{ marginTop: 24 }}>
            <span className="tiny muted">
              <Check size={12} style={{ verticalAlign: -2, color: 'var(--success)' }} />{' '}
              {t('API version v1 · {{version}}', { version: site?.version ?? '1.1.0' })}
            </span>
            <a className="btn btn-sm" style={{ marginLeft: 'auto' }} href={`${apiBase}/site`} target="_blank" rel="noreferrer">
              <ExternalLink /> /site
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
