# Move the site to arthashastras.com

From `arthashastra.learnzzy.com` to `arthashastras.com`, on the same VPS. Do the steps in order. The old address keeps working until step 6.

**Two things to know first**
- A browser keeps the data of each address apart. At the new address you sign in again and your synced data comes back. A change that was not sent before the move stays behind in the old address, so step 5 comes before step 6.
- Phone apps built before the move have the old address inside. They keep working as long as the old address answers `/api`, so keep its DNS record and its certificate.

Nothing in the database changes. Passwords and authenticator codes stay the same. The app has no passkey screens; a passkey made for the old address would have to be made again.

## 1. DNS
At the company where you bought `arthashastras.com`, open the DNS settings. Remove any parking or forwarding record for the same names, then add:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `@` | `167.86.102.41` | 300 |
| A | `www` | `167.86.102.41` | 300 |

With Cloudflare, set both to DNS only (grey cloud). Leave no AAAA record, unless it is the IPv6 address of this server.
Do not touch the `arthashastra` record of `learnzzy.com`.

Wait until both of these show `167.86.102.41`:
```sh
nslookup arthashastras.com
nslookup www.arthashastras.com
```

## 2. New site and certificate (on the VPS)
```sh
cd /opt/arthashastra && git pull
sudo cp infra/vps/nginx-arthashastra.conf /etc/nginx/sites-available/arthashastras
sudo ln -s /etc/nginx/sites-available/arthashastras /etc/nginx/sites-enabled/arthashastras
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d arthashastras.com -d www.arthashastras.com --redirect
```
The new file is called `arthashastras`, with an s at the end. The old one, `arthashastra`, stays as it is for now.

## 3. Settings and deploy (on the VPS)
```sh
sed -i \
  -e 's#^APP_DOMAIN=.*#APP_DOMAIN=arthashastras.com#' \
  -e 's#^RP_ID=.*#RP_ID=arthashastras.com#' \
  -e 's#^RP_ORIGIN=.*#RP_ORIGIN=https://arthashastras.com#' \
  -e 's#^ALLOWED_ORIGINS=.*#ALLOWED_ORIGINS=https://arthashastras.com,https://arthashastra.learnzzy.com#' \
  infra/vps/vps.env
sh infra/vps/deploy.sh
```
It must end with `OK: post checks passed`. A FAIL about uploads in the old site file goes away in step 6.

## 4. Check the new address
Open https://arthashastras.com and sign in. https://www.arthashastras.com must lead to the same page.

## 5. Sync every browser
In each browser where you used the old address: open it, unlock, and wait until nothing is left to send. Then sign in at the new address and check that the latest payments are there. If you added the site to a home screen, remove it and add the new one.

## 6. Send the old address to the new one (on the VPS)
```sh
sudo cp /etc/nginx/sites-available/arthashastra /etc/nginx/sites-available/arthashastra.before-move
sudo cp infra/vps/nginx-old-address.conf /etc/nginx/sites-available/arthashastra
sudo nginx -t && sudo systemctl reload nginx
sh infra/vps/check.sh post
```
If `nginx -t` fails, nothing has changed for visitors. Copy the `.before-move` file back.

To check from any computer:
```sh
curl -sI https://arthashastra.learnzzy.com/ | grep -i location      # https://arthashastras.com/
curl -s  https://arthashastra.learnzzy.com/api/v1/health            # still answers
```

## 7. The Android app and Google Play
- The build scripts now put the new address in the app. Build only after step 4 works.
- Raise `android.versionCode` in `apps/client/app.json` if the current one was already uploaded or shared.
- Open the old app and let it sync before you install the new one. The sign in belongs to the old address, so on the new app sign out once and sign in again (Security). Your data stays on the phone.
- In Play Console change the privacy policy to `https://arthashastras.com/privacy.html` and the account deletion link to `https://arthashastras.com/delete-account.html`. The old links lead there too.

## Going back
Copy `arthashastra.before-move` back over the old site file, set the four values of step 3 to the old address, reload nginx and deploy.
