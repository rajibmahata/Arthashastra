# Move the site to arthashastras.com

From `arthashastra.learnzzy.com` to `arthashastras.com`, on the same VPS. The old address is removed at the end. Do the steps in order.

**Two things to know first**
- A browser keeps the data of each address apart. At the new address you sign in again and your synced data comes back. A change that was not sent before the move stays behind in the old address, so step 5 comes before step 6.
- **Phone apps built before the move stop working** once the old address is gone, because it is built into them. Build and publish a new app first (step 7), or accept that installed apps stay offline until then. Data on the phone is not lost.

Nothing in the database changes. Passwords and authenticator codes stay the same. The app has no passkey screens; a passkey made for the old address would have to be made again.

## 1. DNS
At the company where you bought `arthashastras.com`, open the DNS settings. Remove any parking or forwarding record for the same names, then add:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `@` | `167.86.102.41` | 300 |
| A | `www` | `167.86.102.41` | 300 |

With Cloudflare, set both to DNS only (grey cloud). Leave no AAAA record, unless it is the IPv6 address of this server.

Wait until both of these show only `167.86.102.41`:
```sh
nslookup arthashastras.com 8.8.8.8
nslookup www.arthashastras.com 8.8.8.8
```

## 2. New site and certificate (on the VPS)
```sh
cd /opt/arthashastra && git pull
sudo cp infra/vps/nginx-arthashastra.conf /etc/nginx/sites-available/arthashastras
sudo ln -s /etc/nginx/sites-available/arthashastras /etc/nginx/sites-enabled/arthashastras
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d arthashastras.com -d www.arthashastras.com --redirect
```
The new file is called `arthashastras`, with an s at the end. Let's Encrypt pauses a name for an hour after 5 failed tries, so fix DNS before you repeat this.

## 3. Settings and deploy (on the VPS)
```sh
sed -i \
  -e 's#^APP_DOMAIN=.*#APP_DOMAIN=arthashastras.com#' \
  -e 's#^RP_ID=.*#RP_ID=arthashastras.com#' \
  -e 's#^RP_ORIGIN=.*#RP_ORIGIN=https://arthashastras.com#' \
  -e 's#^ALLOWED_ORIGINS=.*#ALLOWED_ORIGINS=https://arthashastras.com#' \
  infra/vps/vps.env
sh infra/vps/deploy.sh
```
It must end with `OK: post checks passed`. A FAIL about uploads in the old site file goes away in step 6.

## 4. Check the new address
Open https://arthashastras.com and sign in. https://www.arthashastras.com must lead to the same page.

## 5. Sync every browser
In each browser where you used the old address: open it, unlock, and wait until nothing is left to send. Then sign in at the new address and check that the latest payments are there. If you added the site to a home screen, remove it and add the new one.

## 6. Remove the old address (on the VPS and at the DNS provider)
```sh
sudo rm /etc/nginx/sites-enabled/arthashastra
sudo nginx -t && sudo systemctl reload nginx
sh infra/vps/check.sh post
```
The old site file stays in `/etc/nginx/sites-available/arthashastra` as a copy; delete it too if you like. Then delete the `A` record `arthashastra` at the learnzzy.com DNS provider. The certificate for the old address renews on its own until you run `sudo certbot delete --cert-name arthashastra.learnzzy.com`.

## 7. The Android app and Google Play
- The build scripts already put the new address in the app. Build only after step 4 works.
- Raise `android.versionCode` in `apps/client/app.json` if the current one was already uploaded or shared.
- An installed old app cannot reach the server. After the update it opens with the data still on the phone: sign out once and sign in again (Security).
- In Play Console change the privacy policy to `https://arthashastras.com/privacy.html` and the account deletion link to `https://arthashastras.com/delete-account.html`.

## Going back
Link the old site file again (`sudo ln -s /etc/nginx/sites-available/arthashastra /etc/nginx/sites-enabled/`), restore the DNS record, set the four values of step 3 to the old address, reload nginx and deploy.
