#!/usr/bin/env python3
"""End-to-end integration test against a running Vaultline CDN stack.

Usage:
  ADMIN_URL=http://localhost:8090 CDN_URL=http://localhost:8080 \
  ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=... python3 tests/integration.py
"""
from __future__ import annotations

import io
import os
import struct
import sys
import time
import zlib
from pathlib import Path
from urllib.parse import urlparse

import requests


def load_dotenv() -> None:
    env_file = Path(__file__).resolve().parents[1] / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


load_dotenv()

ADMIN = os.environ.get("ADMIN_URL", "http://127.0.0.1:8090").rstrip("/")
CDN = os.environ.get("CDN_URL", "http://127.0.0.1:8080").rstrip("/")
EMAIL = os.environ.get("ADMIN_EMAIL", "admin@example.com")
PASSWORD = os.environ.get("ADMIN_PASSWORD", "test-admin-password-123")
API = f"{ADMIN}/api/v1"
STAMP = str(int(time.time()))
CHECKS = 0


def check(condition: bool, message: str) -> None:
    global CHECKS
    CHECKS += 1
    if not condition:
        raise AssertionError(message)
    print(f"  ok  {message}")


def make_png(width: int = 320, height: int = 200) -> bytes:
    rows = b""
    for y in range(height):
        row = bytearray([0])
        for x in range(width):
            row += bytes([(x * 255) // width, (y * 255) // height, 90, 255])
        rows += bytes(row)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 6))
        + chunk(b"IEND", b"")
    )


class Session:
    def __init__(self) -> None:
        self.s = requests.Session()

    @property
    def csrf(self) -> str:
        return self.s.cookies.get("cdn_csrf", "")

    def headers(self) -> dict[str, str]:
        return {"X-CSRF-Token": self.csrf}

    def json(self, method: str, path: str, **kwargs):
        headers = kwargs.pop("headers", {})
        if method.upper() not in ("GET", "HEAD", "OPTIONS"):
            headers.update(self.headers())
        response = self.s.request(method, f"{API}{path}", headers=headers, timeout=30, **kwargs)
        return response

    def ok(self, method: str, path: str, expected: int = 200, **kwargs):
        response = self.json(method, path, **kwargs)
        if response.status_code != expected:
            raise AssertionError(f"{method} {path}: expected {expected}, got {response.status_code}: {response.text[:400]}")
        if response.headers.get("content-type", "").startswith("application/json"):
            return response.json()
        return response


def main() -> int:
    print("== Auth ==")
    admin = Session()
    login = admin.json("POST", "/auth/login", json={"email": EMAIL, "password": PASSWORD})
    check(login.status_code == 200, "admin login succeeds")
    check(bool(admin.csrf), "csrf cookie is set")
    me = admin.ok("GET", "/auth/me")
    check(me["user"]["role"] == "admin", "session reports admin role")
    check(bool(me["scopes"]), "scopes are exposed")

    site = admin.ok("GET", "/site")
    check(site["siteName"], "site endpoint is public and returns branding")
    check(isinstance(site.get("setupCompleted"), bool), "setup state is exposed to the dashboard")

    public_status = requests.get(f"{API}/status", timeout=20)
    check(public_status.status_code == 200 and public_status.json().get("status") == "operational", "public status endpoint is reachable without auth")
    status_payload = public_status.json()
    check("files" not in status_payload and "storage" not in status_payload and "requests" not in status_payload, "public status exposes no file or traffic data")

    print("== Folders ==")
    folder_name = f"it-folder-{STAMP}"
    folder = admin.ok("POST", "/folders", expected=201, json={"name": folder_name})["folder"]
    check(folder["path"] == folder_name, "folder created at root")
    duplicate = admin.json("POST", "/folders", json={"name": folder_name})
    check(duplicate.status_code == 409, "duplicate folder rejected")

    print("== Upload & CDN ==")
    png = make_png()
    upload = admin.json(
        "POST",
        "/files",
        files=[("file", (f"it-{STAMP}.png", io.BytesIO(png), "image/png"))],
        data={"folderId": folder["id"], "isPublic": "true"},
    )
    check(upload.status_code == 201, f"upload returns 201 (got {upload.status_code}: {upload.text[:200]})")
    payload = upload.json()
    check(payload["uploaded"] == 1, "one file uploaded")
    file = payload["files"][0]
    check(file["path"] == f"{folder_name}/it-{STAMP}.png", "file stored inside folder")
    check(file["isPublic"] is True, "file is public")
    check(file["width"] == 320, "image dimensions detected")

    cdn_get = requests.get(f"{CDN}/{file['path']}", timeout=20)
    check(cdn_get.status_code == 200, "public file served by CDN origin")
    check(cdn_get.headers.get("etag") is not None, "ETag header present")
    check(cdn_get.headers.get("cache-control", "").startswith("public, max-age="), "Cache-Control present")

    ranged = requests.get(f"{CDN}/{file['path']}", headers={"Range": "bytes=0-49"}, timeout=20)
    check(ranged.status_code == 206 and len(ranged.content) == 50, "range request returns 206")

    conditional = requests.get(
        f"{CDN}/{file['path']}", headers={"If-None-Match": cdn_get.headers["etag"]}, timeout=20
    )
    check(conditional.status_code == 304, "conditional request returns 304")

    avif = requests.get(
        f"{CDN}/{file['path']}", headers={"Accept": "image/avif,image/webp,*/*"}, timeout=20
    )
    check(avif.headers.get("content-type") in ("image/avif", "image/webp", "image/png"), "content negotiation responses")

    print("== Conflicts & overwrite ==")
    conflict = admin.json(
        "POST",
        "/files",
        files=[("file", (f"it-{STAMP}.png", io.BytesIO(png), "image/png"))],
        data={"folderId": folder["id"]},
    )
    check(conflict.status_code == 409, "conflicting upload rejected")
    replaced = admin.json(
        "POST",
        "/files",
        files=[("file", (f"it-{STAMP}.png", io.BytesIO(make_png(400, 240)), "image/png"))],
        data={"folderId": folder["id"], "overwrite": "true"},
    )
    check(replaced.status_code == 201, "overwrite upload succeeds")
    check(replaced.json()["files"][0]["id"] == file["id"], "overwrite keeps file id")

    disguised = admin.json(
        "POST",
        "/files",
        files=[("file", (f"fake-{STAMP}.png", io.BytesIO(b"#!/bin/sh\necho pwned\n"), "image/png"))],
        data={"folderId": folder["id"]},
    )
    check(disguised.status_code == 400 and disguised.json()["uploaded"] == 0, "content/extension mismatch rejected")

    print("== Private files & signed URLs ==")
    private = admin.ok("PATCH", f"/files/{file['id']}", json={"isPublic": False})["file"]
    check(private["isPublic"] is False, "file switched to private")
    check("sig=" in private["url"] and "exp=" in private["url"], "signed URL generated")
    denied = requests.get(f"{CDN}/{file['path']}", timeout=20)
    check(denied.status_code == 403, "private file blocked without credentials")
    parsed = urlparse(private["url"])
    signed = requests.get(f"{CDN}{parsed.path}?{parsed.query}", timeout=20)
    check(signed.status_code == 200, "signed URL grants access")

    print("== API keys ==")
    key_data = admin.ok(
        "POST",
        "/api-keys",
        expected=201,
        json={"name": f"it-key-{STAMP}", "scopes": ["files:read", "files:write"], "expiresInDays": 1},
    )
    api_key = key_data["key"]
    key_headers = {"Authorization": f"Bearer {api_key}"}
    listing = requests.get(f"{API}/files", headers=key_headers, timeout=20)
    check(listing.status_code == 200, "API key lists files")
    with_key = requests.get(f"{CDN}/{file['path']}", headers=key_headers, timeout=20)
    check(with_key.status_code == 200, "API key grants access to private origin object")

    read_only = admin.ok(
        "POST", "/api-keys", expected=201, json={"name": f"it-read-{STAMP}", "scopes": ["files:read"]}
    )["key"]
    forbidden = requests.post(
        f"{API}/files",
        headers={"Authorization": f"Bearer {read_only}"},
        files=[("file", (f"denied-{STAMP}.txt", b"no", "text/plain"))],
        timeout=20,
    )
    check(forbidden.status_code == 403, "read-only key cannot upload")

    limited = admin.ok(
        "POST",
        "/api-keys",
        expected=201,
        json={"name": f"it-rate-{STAMP}", "scopes": ["files:read"], "rateLimitPerMin": 10},
    )
    rate_key = limited["key"]
    statuses = [
        requests.get(f"{API}/files?limit=1", headers={"Authorization": f"Bearer {rate_key}"}, timeout=20).status_code
        for _ in range(12)
    ]
    check(statuses[-1] == 429, f"rate limit enforced (statuses: {statuses})")

    print("== Rename, move, purge ==")
    new_name = f"renamed-{STAMP}.png"
    renamed = admin.ok("PATCH", f"/files/{file['id']}", json={"name": new_name})["file"]
    check(renamed["path"] == f"{folder_name}/{new_name}", "file renamed")
    check(requests.get(f"{CDN}/{renamed['path']}", headers=key_headers, timeout=20).status_code == 200, "new path serves")

    parent = admin.ok("POST", "/folders", expected=201, json={"name": f"it-parent-{STAMP}"})["folder"]
    moved = admin.ok("PATCH", f"/folders/{folder['id']}", json={"parentId": parent["id"]})["folder"]
    check(moved["path"] == f"{parent['name']}/{folder_name}", "folder moved into parent")
    moved_file = admin.ok("GET", f"/files/{file['id']}")["file"]
    check(moved_file["path"].startswith(f"{parent['name']}/"), "file path updated after folder move")
    check(
        requests.get(f"{CDN}/{moved_file['path']}", headers=key_headers, timeout=20).status_code == 200,
        "moved private file still served with auth",
    )

    purged = admin.ok("POST", f"/files/{file['id']}/purge")
    check(purged["ok"] is True, "cache purge succeeds")

    print("== Cache TTL & hotlink & CORS ==")
    admin.ok("PATCH", f"/files/{file['id']}", json={"cacheTtl": 120})
    time.sleep(3)
    ttl_response = requests.get(f"{CDN}/{moved_file['path']}", headers=key_headers, timeout=20)
    check("max-age=120" in ttl_response.headers.get("cache-control", ""), "per-file cache TTL applied")

    admin.ok(
        "PATCH",
        "/settings",
        json={"cdn": {"hotlinkProtection": True, "hotlinkAllowlist": ["allowed.example"], "hotlinkAllowEmptyReferer": True}},
    )
    time.sleep(3)
    blocked = requests.get(f"{CDN}/{moved_file['path']}", headers={"Referer": "https://evil.example/x"}, timeout=20)
    check(blocked.status_code == 403, "hotlink protection blocks foreign referer")
    allowed = requests.get(
        f"{CDN}/{moved_file['path']}", headers={"Referer": "https://allowed.example/x", **key_headers}, timeout=20
    )
    check(allowed.status_code == 200, "hotlink allowlist permits configured domain")
    admin.ok("PATCH", "/settings", json={"cdn": {"hotlinkProtection": False}})

    admin.ok("PATCH", "/settings", json={"cdn": {"corsMode": "any"}})
    time.sleep(3)
    cors = requests.get(f"{CDN}/{moved_file['path']}", headers=key_headers, timeout=20)
    check(cors.headers.get("access-control-allow-origin") == "*", "CORS wildcard applied")
    admin.ok("PATCH", "/settings", json={"cdn": {"corsMode": "off"}})

    print("== Origin hardening ==")
    raw_mutation = admin.s.post(
        f"{API}/folders", json={"name": f"it-csrf-{STAMP}"}, timeout=20
    )
    check(raw_mutation.status_code == 403, "session mutation without CSRF is rejected")

    method = requests.put(f"{CDN}/{moved_file['path']}", timeout=20)
    check(method.status_code == 405, "non-GET method on origin returns 405")

    invalid_settings = admin.json("PATCH", "/settings", json={"cdn": {"cacheTtl": -1}})
    check(invalid_settings.status_code == 400, "invalid settings are rejected")

    big_text = ("Vaultline compression test. " * 200).encode()
    text_upload = admin.json(
        "POST",
        "/files",
        files=[("file", (f"it-public-{STAMP}.txt", io.BytesIO(big_text), "text/plain"))],
        data={"isPublic": "true"},
    )
    check(text_upload.status_code == 201, "public text file uploaded")
    text_file = text_upload.json()["files"][0]
    compressed_br = requests.get(
        f"{CDN}/{text_file['path']}", headers={"Accept-Encoding": "br"}, timeout=20
    )
    check(compressed_br.headers.get("content-encoding") == "br", "Brotli compression active")
    compressed_gzip = requests.get(
        f"{CDN}/{text_file['path']}", headers={"Accept-Encoding": "gzip"}, timeout=20
    )
    check(compressed_gzip.headers.get("content-encoding") == "gzip", "gzip compression active")

    html_upload = admin.json(
        "POST",
        "/files",
        files=[("file", (f"it-page-{STAMP}.html", io.BytesIO(b"<!doctype html><script>alert(1)</script>"), "text/html"))],
        data={"isPublic": "true"},
    )
    check(html_upload.status_code == 201, "HTML file can be stored")
    html_file = html_upload.json()["files"][0]
    html_response = requests.get(f"{CDN}/{html_file['path']}", timeout=20)
    check(html_response.headers.get("content-disposition", "").startswith("attachment"), "HTML served as attachment")
    check(html_response.headers.get("x-content-type-options") == "nosniff", "nosniff header present")

    admin.ok("PATCH", "/settings", json={"security": {"publicFilesRequireAuth": True}})
    time.sleep(3)
    anon_public = requests.get(f"{CDN}/{text_file['path']}", timeout=20)
    check(anon_public.status_code == 403, "public files can require authentication")
    auth_public = requests.get(f"{CDN}/{text_file['path']}", cookies=admin.s.cookies, timeout=20)
    check(auth_public.status_code == 200, "authenticated session can read protected public file")
    admin.ok("PATCH", "/settings", json={"security": {"publicFilesRequireAuth": False}})
    time.sleep(2)
    check(requests.get(f"{CDN}/{text_file['path']}", timeout=20).status_code == 200, "public access restored")

    print("== Users & permissions ==")
    editor_email = f"it-editor-{STAMP}@example.com"
    editor_password = "editor-test-password-1"
    user = admin.ok(
        "POST",
        "/users",
        expected=201,
        json={"name": "IT Editor", "email": editor_email, "password": editor_password, "role": "editor"},
    )["user"]
    check(user["role"] == "editor", "editor user created")

    editor = Session()
    check(editor.json("POST", "/auth/login", json={"email": editor_email, "password": editor_password}).status_code == 200, "editor can log in")
    check(editor.json("GET", "/users").status_code == 403, "editor cannot access user administration")
    check(editor.json("GET", "/settings").status_code == 403, "editor cannot read settings")
    check(editor.json("GET", "/stats/overview").status_code == 200, "editor can read stats")
    editor_upload = editor.json(
        "POST",
        "/files",
        files=[("file", (f"editor-{STAMP}.txt", b"hello from editor", "text/plain"))],
        data={"isPublic": "true"},
    )
    check(editor_upload.status_code == 201, "editor can upload")
    editor_file = editor_upload.json()["files"][0]
    check(requests.get(f"{CDN}/{editor_file['path']}", timeout=20).status_code == 200, "editor upload is public")

    print("== Audit & cleanup ==")
    audit = admin.ok("GET", "/audit?limit=100")
    actions = {entry["action"] for entry in audit["entries"]}
    check("file.upload" in actions, "uploads are audited")
    check("settings.update" in actions, "settings changes are audited")

    admin.ok("PATCH", f"/files/{file['id']}", json={"isPublic": True})
    admin.ok("DELETE", f"/files/{editor_file['id']}")
    admin.ok("DELETE", f"/files/{text_file['id']}")
    admin.ok("DELETE", f"/files/{html_file['id']}")
    admin.ok("DELETE", f"/folders/{parent['id']}?recursive=true")
    check(requests.get(f"{CDN}/{moved_file['path']}", timeout=20).status_code == 404, "deleted object returns 404")
    check(admin.json("DELETE", f"/files/{file['id']}").status_code == 404, "deleted file metadata is gone")
    admin.ok("DELETE", f"/users/{user['id']}")
    for key in (key_data["apiKey"]["id"], limited["apiKey"]["id"]):
        admin.ok("DELETE", f"/api-keys/{key}")
    for key_id in [k["id"] for k in admin.ok("GET", "/api-keys")["keys"] if k["name"] == f"it-read-{STAMP}"]:
        admin.ok("DELETE", f"/api-keys/{key_id}")

    print(f"\nAll {CHECKS} checks passed.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:  # noqa: BLE001
        print(f"\nFAILED: {error}", file=sys.stderr)
        sys.exit(1)
