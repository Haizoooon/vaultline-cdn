# Sicherheitskonzept

## Bedrohungsmodell

Angenommen wird ein öffentlich erreichbarer CDN-Origin. Angreifer können:

- beliebige HTTP-Requests an öffentliche URLs senden,
- sich am Dashboard anmelden, wenn sie gültige Zugangsdaten besitzen,
- API-Keys kompromittieren,
- schadhafte Dateien hochladen (sofern sie Schreibrechte haben),
- Pfade, Header und Multipart-Felder manipulieren.

Nicht Teil des Modells: Root-Zugriff auf den Host, Supply-Chain-Angriffe auf Docker-Images, Netzwerk-Mitm ohne TLS.

## Authentifizierung und Sessions

- Passwörter: **scrypt** (N=16384, r=8, p=1, 64-Byte-Key, 16-Byte-Salt), Format `scrypt$N$r$p$salt$hash`, Vergleich mit `timingSafeEqual`.
- Session-Token: 32 zufällige Bytes, im Cookie nur als Klartext, in der DB nur als SHA-256-Hash.
- Cookies: `HttpOnly`, `SameSite=Lax`, `Secure` per `COOKIE_SECURE=true`, Pfad `/`, Ablauf aus den Einstellungen.
- CSRF: zusätzliches Zufallstoken in DB + lesbarem Cookie; alle schreibenden Session-Requests benötigen `X-CSRF-Token` (konstantzeitiger Vergleich).
- Login-Brute-Force: Rate-Limit pro IP (Default 10 Versuche / 5 Minuten), Fehlversuche im Audit.
- Passwortwechsel löscht alle anderen Sessions; Deaktivieren/Löschen eines Benutzers löscht dessen Sessions.
- Letzter aktiver Admin kann weder gelöscht noch herabgestuft/deaktiviert werden; niemand kann sich selbst deaktivieren/löschen.

## API-Keys

- Format `cdn_<12-hex-prefix>_<32+ base64url>`, Prefix dient dem Lookup, gespeichert wird nur ein HMAC-SHA-256-Hash mit `APP_SECRET`.
- Scopes: `files:read`, `files:write`, `files:delete`, `folders:write`, `stats:read`, `admin`.
- Keys können maximal die Scopes der eigenen Rolle erhalten (keine Privilegieneskalation).
- Ablaufdatum, eigener Rate-Limit, Widerruf (`revoked_at`), `last_used_at`.
- Verwaltung nur über Dashboard-Sessions, nicht über API-Keys.
- `APP_SECRET`-Wechsel invalidiert alle Key-Hashes und signierten URLs.

## Upload-Sicherheit

1. Endungs-Allowlist aus den Einstellungen (Default: breite Liste harmloser Medien/Dokumente/Archive, keine Server-Skripte).
2. Namen: Unicode-NFC, max. 180 Zeichen, keine `/ \ : * ? " < > |`, Steuerzeichen, `..`, führende `.`/`_`; Sanitisierung des Browser-Dateinamens.
3. Größenlimit pro Datei und Anzahl pro Request; zusätzlich globales Quota und Restplattenprüfung.
4. Streaming in `tmp/`, SHA-256 während des Schreibens, harte Größenprüfung (auch bei manipulierten Multipart-Headern).
5. **Magic-Byte-Validierung** mit `file-type`; abweichende Endung → 400. Binärformate ohne erkennbare Signatur werden abgelehnt, Textformate über eine explizite Allowlist zugelassen. Ausführbare Signaturen (EXE, ELF, Mach-O, shared libs, MSI, Skripte) sind blockiert.
6. Atomarer Rename; DB-Insert erst nach erfolgreichem Schreiben, Cleanup bei Fehlern.
7. Bildverarbeitung mit `sharp` (nur Metadaten/Varianten, keine Ausführung).
8. nginx führt keine Dateien aus: keine CGI/FastCGI/Perl-Handler, `default_type application/octet-stream` bei Unbekanntem, `X-Content-Type-Options: nosniff`.

### Aktive Inhalte

- HTML/XHTML/JS/SWF/XSL werden mit `Content-Disposition: attachment` ausgeliefert und können nicht als Seite auf der CDN-Domain gerendert werden.
- SVG wird inline ausgeliefert, aber mit `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, sodass Skripte im SVG-Dokument nicht laufen.
- Es gibt keine Directory Listings, keine Ausführung, keine Upload-Verzeichnisse im Webroot der Admin-SPA.

## Path Traversal und Dateisystem

- Alle relativen Pfade werden segmentweise geprüft (keine leeren Segmente, `.`, `..`, Steuerzeichen, Backslashes).
- `safeJoin` verifiziert nach `resolve()`, dass der Zielpfad innerhalb des jeweiligen Storage-Trees liegt.
- URL-Pfade werden beim Signieren/Serialisieren segmentweise URI-encodiert.
- Private und öffentliche Dateien liegen in getrennten Bäumen; Varianten und Thumbnails ebenfalls getrennt bzw. nur über die API erreichbar.
- `_`-Präfix ist für interne Verzeichnisse reserviert und per nginx-Location blockiert.

## Private Dateien

- Standardmäßig öffentlich; pro Datei deaktivierbar (oder global „privat“ als Default).
- Zugriff über signierte URL: `exp` (Unix-Zeit) + HMAC-SHA-256 über `<pfad>:<exp>`; Ablauf konfigurierbar; konstantzeitige Prüfung; Signatur an den Pfad gebunden (kein Pfad-Austausch).
- Alternativ API-Key mit `files:read` oder Dashboard-Session, geprüft im internen `auth_request`.
- nginx cached Auth-Entscheidungen nicht. Bewusst wurde `open_file_cache` deaktiviert, weil es nach einem Sichtbarkeitswechsel noch offene Dateideskriptoren hätte ausliefern können.
- Optional `publicFilesRequireAuth`: erzwingt Auth auch für öffentliche Dateien (internes CDN).

## Transport und Header

HSTS wird nicht automatisch gesetzt, weil der Standard-TLS-Endpunkt self-signed ist. Bei Betrieb hinter einem echten TLS-Proxy sollte HSTS dort aktiviert werden.

Am Origin:

- TLS 1.2/1.3, moderne Ciphers, Session-Tickets aus
- `server_tokens off`
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`
- CORS nur für konfigurierte Origins
- Methoden auf GET/HEAD/OPTIONS begrenzt
- Hotlink-Schutz über Referer-Allowlist (opt-in)
- Range-, ETag- und Conditional-Requests ohne Sonderpfade
- Fehlerseiten ohne Stacktraces

Am Dashboard (nginx):

- strikte CSP (`default-src 'self'`, kein Inline-Script, `frame-ancestors` via XFO, `object-src 'none'`)
- Assets immutable gecacht, HTML `no-cache`
- `/api`-Proxy setzt `X-Forwarded-*`; Backend vertraut nur dem internen Proxy

## SQL-Injection und XSS

- Ausschließlich parametrisierte Queries (`pg`-Placeholder); dynamische SQL-Fragmente nur aus festen Whitelists (Sortierung, Statusklassen).
- React rendert Werte escaped; `dangerouslySetInnerHTML` wird nicht verwendet.
- Audit-/Meta-Daten werden als `jsonb` gespeichert und nur als Text/JSON dargestellt.
- Dateinamen werden in der UI escaped und in `title`/`aria-label` verwendet.
- Die API liefert `application/json` mit `no-store`; Upload-Antworten enthalten keine HTML-Fragmente.

## Öffentliche Statusseite

`/status` und `/api/v1/status` sind bewusst ohne Auth erreichbar, liefern aber **keine** Datei-, Benutzer-, Traffic- oder Speicherdaten. Sie zeigen nur Betriebsstatus, Version, Uptime, CDN-Domain, öffentliche Basis-URL, TLS-Modus und ob die API aktiviert ist. Damit sind sie für Uptime-Monitor und Statusseiten geeignet, ohne interne Informationen zu leaken.

## Setup-Wizard

Der Wizard ist nur für authentifizierte Admins erreichbar. Er speichert ausschließlich reguläre Einstellungen und markiert `general.setupCompleted`. Er kann keine Benutzer anlegen, Rechte erhöhen oder Container neu starten. „Skip“ setzt ebenfalls nur das Flag und ändert sonst nichts.

## Rate-Limiting

- API-Keys: pro Key konfigurierbar (Default 600/min), Upload separat (Default 60/min).
- Login: pro IP (Default 10 / 5 min).
- Redis als verteilter Zähler; bei Redis-Ausfall automatischer In-Memory-Fallback (pro Prozess).
- Antworten: `429`, `Retry-After`, `RateLimit-*`-Header.

## Container-Härtung

- `backend`: UID 1000, read-only Root-FS, `/tmp` tmpfs, `cap_drop: ALL`, `no-new-privileges`.
- `frontend` und `cdn`: read-only Root-FS, tmpfs für PID/Cache, `no-new-privileges`, keine privilegierten Ports im Container (8080/8443).
- Nur `frontend` (8090) und `cdn` (8080/8443) sind nach außen gemappt; DB, Redis und Backend liegen im internen Bridge-Netz.
- Volume-Ownership wird durch einen einmaligen `permissions`-Container gesetzt.
- Docker-Logs rotieren (`max-size`, `max-file`), nginx-Access-Log wird bei 200 MB weich rotiert.

## Secrets

- Nur in `.env` / Container-Umgebung, nicht im Repository (`.gitignore`).
- `.env.example` enthält ausschließlich Platzhalter.
- `install.sh` erzeugt zufällige Secrets und setzt `.env` auf `0600`.
- Keine Secrets in Logs: Fehlerantworten sind generisch; API-Keys werden nur einmal im Klartext ausgegeben.

## Bewusste Restrisiken

- Ein kompromittierter API-Key mit Schreibrechten kann Dateien ersetzen/löschen, bis er widerrufen wird. Deshalb pro Anwendung ein eigener Key.
- Referer-basierter Hotlink-Schutz ist umgehbar (Referer kann gefälscht werden); er ist eine Missbrauchsbremse, kein Zugriffsschutz. Für echten Schutz: private Dateien + signed URLs.
- Self-signed TLS schützt nicht vor MitM; im Produktivbetrieb echte Zertifikate verwenden.
- `APP_SECRET` ist zentral: Rotation erfordert neue API-Keys und invalidiert signed URLs.
- Der öffentliche Origin kann mit vielen Requests überlastet werden. Netzwerk-/DDoS-Schutz und ggf. nginx-`limit_req` müssen je nach Bedrohungslage ergänzt werden.

## Meldung von Schwachstellen

Bitte vertraulich an den Betreiber der jeweiligen Installation. Keine öffentlichen Issues mit Exploit-Details, bevor ein Fix bereitsteht.
