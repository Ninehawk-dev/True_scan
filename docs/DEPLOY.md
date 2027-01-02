# Deploying TrueScan on the EC2 server

This records how the live server is set up, so it is no longer only in someone's head.
It holds no secrets. Keys, passwords and database addresses live only in
`/opt/truescan/.env` on the server (mode 600) and in the owner's password manager.

## Layout on the server

| What | Where |
|---|---|
| Source for the last deploy | `/opt/truescan/src` |
| Environment (secrets) | `/opt/truescan/.env` |
| Persistent data (Docker volume) | `/opt/truescan/data` (includes `private_files/`, never served directly: artwork PDFs, report photos, and in `retakes/` the scan photos that were sent back for another one, removed after 90 days) |
| Dashboard files | `/var/www/truescan` |
| Shopper app files | `/var/www/truescan-shop` (served under `/shop/`) |
| nginx site | `/etc/nginx/sites-available/truescan` |
| Stale-asset helper | `/opt/truescan/refresh-assets.sh` (run after every dashboard deploy) |
| Containers | `truescan-app` (API, 127.0.0.1:8000) and `truescan-worker` (`python worker.py`) |

## Environment variables the server uses

Names only. Values are never written in the repo.

`APP_ENV`, `MONGODB_URI`, `MONGODB_DB`, `TRUESCAN_MASTER_KEY`, `LOOKUP_HMAC_KEYS`,
`GODMODE_USERNAME`, `GODMODE_PASSWORD_HASH`, `MFA_ENFORCE`, `TRUSTED_PROXY_HOPS`, `PORT`,
`LOCAL_FILE_STORE`, `VERIFY_BASE_URL`, `CORS_ORIGINS`.

Changing `.env` needs the containers recreated (restart is not enough). Back it up first:
`sudo cp -p /opt/truescan/.env /opt/truescan/.env.bak-<reason>`.

## Backend deploy

1. From the repo: `git archive --format=tar.gz -o src.tgz HEAD`, then `scp` it to `/tmp/src.tgz`.
2. On the server: `gzip -t /tmp/src.tgz`, then `sudo tar -xzf /tmp/src.tgz -C /opt/truescan/src`.
3. `cd /opt/truescan/src && sudo docker build -f backend/Dockerfile -t truescan-engine:new .`
4. Keep a rollback: `sudo docker tag truescan-engine:latest truescan-engine:prev`, then
   `sudo docker tag truescan-engine:new truescan-engine:latest`.
5. Recreate both containers:
   - app: `docker run -d --name truescan-app --restart unless-stopped --env-file /opt/truescan/.env -p 127.0.0.1:8000:8000 -v /opt/truescan/data:/app/backend/data truescan-engine:latest`
   - worker: the same, without `-p`, ending in `python worker.py`
6. Check `curl http://127.0.0.1:8000/api/health` returns `{"status":"ok"}`.

## Dashboard deploy

1. `cd frontend/dashboard && npm run build`
2. `tar -czf dash.tgz -C dist .`, `scp` to `/tmp`, then on the server
   `sudo tar -xzf /tmp/dash.tgz -C /var/www/truescan`, delete assets older than 14 days,
   and run `sudo /opt/truescan/refresh-assets.sh`.

## Shopper app deploy

The shopper app needs the API address at build time. Empty means mock data, so it must be set:

```
cd frontend/webapp
VITE_API_BASE_URL=https://<host> npm run build -- --base=/shop/
```

`<host>` is the same address the dashboard uses (no trailing slash). The files in `dist` go to
`/var/www/truescan-shop`. After any change of host, rebuild: the address is baked into the files.
Browser storage (scan history, location choice) belongs to the old address and starts empty on the new one.

## HTTPS

Browsers allow the camera and location only on secure pages, so the public site must be HTTPS.

1. Install: `sudo apt install certbot python3-certbot-nginx`.
2. Back up the site file, then get a certificate without letting certbot rewrite it:
   `sudo certbot certonly --nginx -d <host>`.
3. Replace `/etc/nginx/sites-available/truescan` with the two-server form below, then
   `sudo nginx -t && sudo systemctl reload nginx`.
4. Check renewal: `sudo certbot renew --dry-run`. The package installs a renewal timer.
5. Check from outside: `http://<host>` redirects to `https://<host>`, `/api/health` is ok.

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    # Certbot's nginx plugin adds its own challenge location while renewing.
    return 301 https://<host>$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    http2 on;
    server_name <host>;

    ssl_certificate     /etc/letsencrypt/live/<host>/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/<host>/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 30m;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy strict-origin-when-cross-origin always;
    add_header Permissions-Policy "camera=(self), geolocation=(self)" always;
    # Short while the address is only a test name; raise it once the real domain is in place.
    add_header Strict-Transport-Security "max-age=3600" always;

    root /var/www/truescan;
    index index.html;

    # ... the same location blocks as the port-80 file used before:
    # the engine proxy, /assets/, /shop/assets/, /shop/, and the dashboard fallback.
    # Keep: proxy_set_header X-Forwarded-Proto $scheme;
}
```

Notes:

- Because nginx is the only proxy in front of the app, `TRUSTED_PROXY_HOPS=1` stays correct.
- `VERIFY_BASE_URL` is a bare origin with no path (`https://<host>`). Printed QR codes keep
  whatever address is set when they are made, so use a domain you own before printing labels for sale.
  A test name (an IP address or `sslip.io`) is only for testing.
- `CORS_ORIGINS` stays empty while the dashboard and shopper app are served from the same host as the API.
