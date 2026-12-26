# Publishing a release

Once, before the first release:

1. `node scripts/release-key.mjs <file outside the project>` makes the key that signs updates. Keep that file in two safe places. If it is lost, installed programs can no longer update themselves. If somebody else gets it, they can send updates to everybody.
2. Put the public key it prints and the name of the repository (`owner/name`) into `apps/desktop/update.json`.
3. Put the unpacked uBlock Origin Lite for Chromium into `apps/desktop/adblock/`. It is not kept in git. Without it the program works, but does not offer the ad blocker. Link its source code in the description of the release: its license, GPL-3.0, asks for that.

Every time:

1. Raise `version` in `package.json` and `apps/desktop/package.json`. The program shows the second one.
2. `npm test`, `npm run typecheck`, `npm run check-clean`, then `npm run exe`.
3. Check the built program: `BM_EXE=<file> node apps/desktop/test/smoke.mjs`.
4. `node scripts/release-sign.mjs apps/desktop/release/BrowserManager-Setup-<version>.exe <key file> "<what is new>"`.
5. Publish both programs together with `latest.json`, `latest.json.sig` and `SHA256SUMS.txt`. The program looks for updates only in the latest release.
