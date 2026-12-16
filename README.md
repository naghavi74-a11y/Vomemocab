# Vomemocab

Learn the words you meet: study sheets written by your AI model, daily practice,
listening, and exams.

This repository builds the **phone app**: the same screens and logic as the
Windows app, running in the browser and installable on an iPhone.

## Install on iPhone

1. Open **https://naghavi74-a11y.github.io/Vomemocab/** in Safari.
2. Tap **Share**, then **Add to Home Screen**.
3. Open Vomemocab from the Home Screen and choose your AI model in **Settings**.

Your words stay on the phone. To move them between the PC app and the phone,
use **Settings → Backup**.

## How it is built

`web/build.mjs` bundles `src/main` (the app's logic) into the page and copies
`src/renderer` (the screens). GitHub Actions runs it on every push and
publishes `web/dist` on GitHub Pages.
