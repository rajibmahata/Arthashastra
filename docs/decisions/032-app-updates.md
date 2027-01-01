# 032 Telling people about a new version

Date: 2027-01-01 (CR-094). The owner asked that the phone says by itself when a new version is on Google Play, with its short release note, and approved it the same day.

## Decided
- **The phone asks Google Play itself** (the in-app updates library), twice a day and when Home opens. Google Play answers for the account on that phone, so a version still in review, or in a test the person did not join, is never announced. No push server, no new permission.
- **The release note comes from our own site**, because Google Play does not hand its own release notes to the app. They are in `apps/client/public/release-notes/arthashastra-release-notes.json`, by versionCode. The normal website deploy puts them live. Until then the notification comes without the note. A test fails when versionCode is raised without a note.
- **Two notifications, each once for a version:** "is ready" opens the Google Play page; "is updated" comes right after an update, also when Google Play updated the app by itself at night. The second note is inside the app and needs no network.
- **The same on Home**, as a card, for people who do not allow notifications. Later holds until the app is started again.
- **A job of its own**, not part of the alerts job. That one needs the data key and is off unless turned on, and expo-background-task has one pace for all its tasks. This one never opens the database.
- **The app from the file on our site** cannot be updated by Google Play (another signing key), so it compares itself with `arthashastra.apk.version` on our site and opens the install page.
- **Its own channel, App updates**, so it can be switched off in the phone settings without losing money alerts.

## Limits
- Phones that have 1.5.0 or older do not have this check. It starts to work from the version after the first one that contains it.
- Google Play can take some hours to offer a new version to a phone, and Android can delay the check in battery saver.
- Nothing about the person is sent. Google Play sees the request of its own store app, and our site sees a request for a public file.
