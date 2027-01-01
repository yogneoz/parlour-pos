# HTTPS on the shop Wi-Fi (PWA install, offline app and passkeys)

The app works on `http://<shop-pc-ip>:3000` on the shop Wi-Fi. But browsers allow the
service worker, **Install app**, offline mode and **passkeys** only on `https://` or
`http://localhost`. To install the app on phones and other PCs, put a small HTTPS front
door in front of the local app with `scripts/https-proxy.mjs` (no new packages).

```
Phone / tablet  --https://parlour.local:3443-->  https-proxy.mjs  --http://127.0.0.1:3000-->  Next.js app
```

The proxy and the app run on the same shop PC. Only the proxy port (default 3443) needs to
be open in Windows Firewall. The app itself stays local and offline.

**Use local-only mode when you do not need LAN HTTP access.** `npm run dev:local` and
`npm run start:local` bind the app to `127.0.0.1` only. The default `npm run dev` and
`npm run start` bind to all interfaces for LAN use. The app sets the cookie `Secure` flag
automatically when `X-Forwarded-Proto: https` is present (the HTTPS proxy sends it) or the
request URL is HTTPS; plain HTTP on localhost or LAN keeps cookies non-secure so sign-in
still works.

**Passkeys need a shop name, not an IP address.** Browsers reject an IP address as a
passkey site. PIN and password work on the IP address. To use passkeys, give the shop PC a
network name (for example `parlour.local`) and open the app at
`https://parlour.local:3443`. Step 2 explains how.

## 1. Build and start the app

In Git Bash on the shop PC:

```bash
npm run build
npm run start        # serves http://127.0.0.1:3000 (also on the LAN, but use the proxy)
# or: npm run start:local   (127.0.0.1 only, no LAN access)
```

Keep this window open.

## 2. Choose a shop name and make a certificate

Use the shop PC's fixed Wi-Fi IP (example `192.168.1.20`). Find it with `ipconfig`.
Do not use `localhost` in the certificate: phones connect by IP or by the shop name.

Passkeys also need a name that points to this IP, for example `parlour.local`. Pick one way
to make the name resolve on your Wi-Fi:

- **Router local DNS (best for phones):** add a local DNS record `parlour.local` →
  `192.168.1.20` in the router. Many routers call this "Local DNS", "DNS hostnames" or
  "Address Reservation".
- **A domain you own:** for example `pos.example.com`, with an A record that points to
  `192.168.1.20`. It works on the shop Wi-Fi only.
- **Hosts file:** add the line `192.168.1.20 parlour.local` to
  `C:\Windows\System32\drivers\etc\hosts` on the shop PC. Android and iPhone do not let
  you edit the hosts file. Use router DNS for phones.

Replace `parlour.local` below with the name you chose, and `192.168.1.20` with your IP.
The certificate must include the IP address (for PIN and password by IP) and the name
(for passkeys and phone install).

### Option A — mkcert (easiest for many phones)

Install mkcert once on the shop PC (`winget install FiloSottile.mkcert` or from the
mkcert releases page), then run in Git Bash:

```bash
mkdir -p certs
mkcert -install
mkcert -cert-file certs/parlour.crt -key-file certs/parlour.key 192.168.1.20 localhost 127.0.0.1 parlour.local
```

`mkcert -install` adds a local root certificate (CA) on the shop PC. Copy that root CA
file (find its path with `mkcert -CAROOT`) to every phone/tablet and install it as a
trusted certificate (see step 4). `certs/` is gitignored; never commit the key.

### Option B — PowerShell self-signed certificate (no extra tools)

Run PowerShell **as Administrator** on the shop PC:

```powershell
$ip = "192.168.1.20"
$name = "parlour.local"
$cert = New-SelfSignedCertificate -DnsName $ip,"localhost",$name -CertStoreLocation "Cert:\LocalMachine\My" -FriendlyName "Parlour POS LAN" -NotAfter (Get-Date).AddYears(3)
New-Item -ItemType Directory -Force certs | Out-Null
$pwd = ConvertTo-SecureString -String "change-this-password" -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath "certs\parlour.pfx" -Password $pwd | Out-Null
$cert | Export-Certificate -FilePath "certs\parlour.crt" -Type CERT | Out-Null
```

Convert the PFX to PEM files for the proxy (Git Bash):

```bash
openssl pkcs12 -in certs/parlour.pfx -clcerts -nokeys -out certs/parlour.crt
openssl pkcs12 -in certs/parlour.pfx -nocerts -nodes -out certs/parlour.key
```

Phones do not trust a self-signed certificate by default. Install `certs/parlour.crt` on
each device as a trusted CA (Android: Settings → Security → Encryption & credentials →
Install a certificate → CA certificate; iPhone: open the file, install the profile, then
Settings → General → About → Certificate Trust Settings → turn it on). If a phone refuses
to trust it, use Option A.

## 3. Start the HTTPS proxy

In a second Git Bash window (keep it open while the shop uses the app):

```bash
node scripts/https-proxy.mjs --cert certs/parlour.crt --key certs/parlour.key
```

Defaults: HTTPS on `0.0.0.0:3443`, forwards to `http://127.0.0.1:3000`. Options:
`--port`, `--host`, `--target` (or env `HTTPS_CERT`, `HTTPS_KEY`, `HTTPS_PORT`,
`HTTPS_HOST`, `HTTPS_TARGET`).

The proxy passes the name you type in the browser to the app, so passkeys see the shop
name. No extra setting is needed.

If the app is not running, the proxy shows a short "not reachable" message instead of a
browser error.

## 4. Open and install on other devices

1. Connect the phone/tablet to the shop Wi-Fi.
2. First install the root CA certificate from step 2 on that device (needed once).
3. Open the HTTPS address in Chrome or Edge:
   - `https://192.168.1.20:3443` works for PIN, password and app install.
   - `https://parlour.local:3443` is the passkey address. If this page does not open, the
     phone cannot find the name. Fix router DNS first (see step 2).
4. Sign in with your user PIN.
5. Install the app: menu → **Install app** / **Add to Home screen**.
6. Passkeys (optional): open **My Account → Passkeys → Add passkey**, then sign out and
   use the **Passkey** tab on the login screen. A passkey made on a phone stays on that
   phone (or its password manager). To add one for the shop PC, open
   `https://parlour.local:3443` (or `http://localhost:3000`) in Chrome or Edge on the shop
   PC and add it in **My Account**.

After the first load the app shell opens offline. Billing and reports still need the shop
PC to be on and the app server to be running, because all data lives on the shop PC.

## 5. Windows Firewall

Allow inbound TCP on the proxy port (3443) from the shop Wi-Fi only. In PowerShell as
Administrator:

```powershell
New-NetFirewallRule -DisplayName "Parlour POS HTTPS 3443" -Direction Inbound -Protocol TCP -LocalPort 3443 -Action Allow -Profile Private
```

Keep port 3000 closed from the LAN if you only want encrypted access; the proxy talks to
the app on the same PC through `127.0.0.1`.

## 6. Notes and troubleshooting

- The certificate is tied to the IP address and the name. If the shop PC's IP changes,
  make a new certificate with the new IP and reinstall the CA on phones (or set a static
  IP / DHCP reservation on the router).
- Passkeys are tied to the shop name too. If the name changes, add a new passkey.
- "Passkeys need a site name, not an IP address": the address bar shows an IP address.
  Open `https://parlour.local:3443` (with your name) instead. PIN and password still work
  on the IP address.
- `hostname.local` mDNS names do not resolve on every phone or router. Use router DNS or
  a domain you own for passkeys on phones.
- `npm run dev` is fine for a quick test, but use `npm run build` + `npm run start` for
  daily use. If dev live reload does not connect through the proxy, use the production
  server.
- Stop the proxy with `Ctrl+C` when you stop the app for the day. Daily and automatic
  backups stay in the local `backups/` folder; set a second-copy folder in
  **Settings → Backups** (for example a USB drive) so a copy leaves the PC.
- `certs/` is in `.gitignore`. Never commit certificate keys.
- `https-proxy.mjs` passes WebSocket upgrades too, in case you use the dev server.
- If a phone shows "Your connection is not private", the CA certificate is not installed
  or not trusted on that device. Recheck step 2 and step 4.

## Quick check

```bash
curl -k https://127.0.0.1:3443/login -o /dev/null -w "%{http_code}\n"
curl -k https://192.168.1.20:3443/login -o /dev/null -w "%{http_code}\n"
curl -k https://parlour.local:3443/login -o /dev/null -w "%{http_code}\n"
```

`200` means the proxy, the app and the name are working.
