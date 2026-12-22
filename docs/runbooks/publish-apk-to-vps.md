# Publish the Android app (APK) on the VPS

Use this when the front page or the install page says **The Android app is not published on this site yet**. That message is correct until a real APK and its fingerprint file are on the server. The download button and the QR code appear by themselves once both files are there.

The server never builds the APK. You build it on your computer, then copy two files to the VPS:

| File on the VPS | What it is |
| --- | --- |
| `arthashastra.apk` | The signed app |
| `arthashastra.apk.sha256` | Its fingerprint. The site checks this file to decide the APK is real. It must match the APK exactly |
| `arthashastra.apk.version` | One line such as `0.1.0 (build 1)`, shown on the front page. Optional, but replace it with every new APK or the page shows the old version |

## Two different places (do not mix them up)

| Place | Folder | What it is for |
| --- | --- | --- |
| **Your computer** | `F:\tmp\publish` | A staging folder. You put the two files here, check them, then send them. Nothing is served from here. Any folder works, this is only the one used in these steps |
| **The VPS** | `/opt/arthashastra/infra/web-dist/downloads/` | The only place the website serves the app from. Files must end up here |

How the VPS path is checked against the code: the repo lives in `/opt/arthashastra`; `infra/vps/vps.env` sets `WEB_ROOT=./web-dist`, which is `infra/web-dist`; the web container mounts that folder read-only as `/srv`; its rule `/downloads/*` serves real files from `/srv/downloads` and answers 404 when a file is missing. The caddy container in front passes everything except `/api` to the web container.

## 1. Build the APK (on your computer)

Follow `docs/runbooks/android-release.md`. In short, in Git Bash:

```
cd apps/client
EXPO_PUBLIC_API_URL=https://arthashastra.learnzzy.com bash scripts/build-android-release.sh
```

The script prints the signer. It must show `CN=Arthashastra` and not "Android Debug". The signer SHA-256 of our key starts `6e1d30d4`. Use the same key every time, or phones will refuse the update.

Output: `apps/client/android/app/build/outputs/apk/release/app-release.apk`

## 2. Make the fingerprint file

The name inside the file must be `arthashastra.apk`, because that is the name on the server. In Git Bash, in the staging folder on your computer, `F:\tmp\publish`:

```
mkdir -p /f/tmp/publish && cd /f/tmp/publish
cp /e/rajibmahata/Arthashastra/apps/client/android/app/build/outputs/apk/release/app-release.apk arthashastra.apk
sha256sum arthashastra.apk > arthashastra.apk.sha256
cat arthashastra.apk.sha256
cp /e/rajibmahata/Arthashastra/apps/client/android/app/build/outputs/apk/release/app-release.apk.version arthashastra.apk.version
```

You should see one line: 64 letters and digits, a space, a star or space, then `arthashastra.apk`.

## 3. Copy the files from your computer to the VPS

Run this on your computer, from `F:\tmp\publish` (the files you made in step 2). The part after the colon is the folder on the VPS.

Replace `<user>` with your VPS login. The address is in `docs/DEPLOY-VPS.md`. If you log in with a key file, add `-i <path to your key>` to both commands. Keep the key file private and never commit it.

```
scp arthashastra.apk arthashastra.apk.version arthashastra.apk.sha256 <user>@167.86.102.41:/opt/arthashastra/infra/web-dist/downloads/
```

If the folder does not exist yet, create it first:

```
ssh <user>@167.86.102.41 "mkdir -p /opt/arthashastra/infra/web-dist/downloads"
```

Copy the APK first, then the `.sha256`. The site shows the download only when the `.sha256` is there, so nobody can download a half copied file.

## 4. Check it worked

From any computer:

```
curl -sI https://arthashastra.learnzzy.com/downloads/arthashastra.apk | head -5
curl -s  https://arthashastra.learnzzy.com/downloads/arthashastra.apk.sha256
```

- The first must say `200` and a size of about 70 MB. If it says `404`, the file is in the wrong folder. If the size is about 1.6 KB, it is a web page and not the app.
- The second must print the same fingerprint as in step 2.

Then open https://arthashastra.learnzzy.com on a phone. The **Download for Android** button and the QR code should show. Download, allow installs from this source when Android asks, and install.

No restart is needed. The web container reads the folder directly. The 404 rule and the download file name come from the current `infra/web/Caddyfile`, so run `git pull && sh infra/vps/deploy.sh` once if the VPS was deployed before PR #50 was merged.

## Updating the app later

1. Raise `android.versionCode` in `apps/client/app.json` (it is 1 today, so raise it before the first update that people install from the website), build again (step 1).
2. Make a new `.sha256` (step 2) and copy the files over the old ones (step 3).
3. Phones with the app installed take the new file as an update, as long as it is signed with the same key.

A normal server deploy (`git pull && sh infra/vps/deploy.sh`) keeps the `downloads` folder, so the APK is not lost. It is also not in git (the folder is ignored), so a new VPS needs the two files copied again.

## If something goes wrong

| What you see | Cause | Fix |
| --- | --- | --- |
| Still says not published | `.sha256` missing, in the wrong folder, or not a 64 character fingerprint | Check step 3 and the `curl` of the `.sha256` |
| Download is about 1.6 KB | The file is a web page, not the app | Copy the real APK again |
| Phone says App not installed | Signed with a different key than the installed app, or an older versionCode | Use the same key; raise versionCode; as a last resort uninstall first (unsynced data on the phone is lost) |
| Phone blocks the install | Installs from this source are off | Settings, allow installs from your browser, once |
