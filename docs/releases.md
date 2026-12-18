# Releasing Agent Canvas

The baseline tag `v0.0.0` points to the same commit as the final legacy tag `v0.2.43`. Keep both. The first release in the new series is `v0.0.1`. Every installed build advances the patch. A big, impactful change advances the minor and resets the patch. Published tag names are reserved, including the old `v0.2.x` series. Skip reserved versions when a future release would collide.

1. Land completed work on dev. Check the work ledger, main checkout and side branches. Use the account's GitHub noreply identity in this repository. On a new checkout obtain it with `gh api user --jq '(.id | tostring) + "+" + .login + "@users.noreply.github.com"'` and set it with `git config --local user.email`.
2. Advance `version` in package.json and both root version fields in package-lock.json. Increase the positive integer `releaseBuild` in package.json above both the previous release and any locally installed build. Check the installed version and build before choosing the next patch, even when the latest GitHub release is older. The first new build uses 1. macOS displays the package version and uses this counter as CFBundleVersion. Within the new series both version and build must advance. A missing counter identifies a legacy build.
3. Add a dated section headed `## [X.Y.Z] - YYYY-MM-DD` to CHANGELOG.md. Describe the user-visible changes since the previous release under Added, Changed and Fixed as applicable. Keep paths, personal information and private screenshots out.
4. Run typecheck and the full test suite. Inspect outgoing commit metadata with `git log --format='%ae %ce' origin/dev..HEAD`. Check each outgoing commit, its message and the tracked tree for credentials, personal information, local settings, captures and generated files. Run `npm run check:privacy` with Gitleaks 8 installed to scan the outgoing range and a temporary export of the committed tree. Review binary files and attribution separately. Review every finding before publishing.
5. Commit only package.json, package-lock.json and CHANGELOG.md as `Release vX.Y.Z`. From clean dev, run `npm run release`. It checks raw author and committer identities since the baseline, validates the release commit, tags it, pushes dev and the release tag atomically, and publishes the matching changelog entry as the latest GitHub Release. It requires an authenticated GitHub CLI. If publication fails after pushing, rerun from the same release commit. Preserve published history.
6. Install from the main checkout with `npm run update-app`. Check the installed display version and build number after its normal relaunch.

## Public Mac download

When shipping a DMG, run `AC_PUBLIC_DMG=1 npm run package` from the clean release commit before publishing. The flag omits the local checkout path and disables checkout-based updates in that build. Leave it unset for the local install. Check the version, build and privacy of the packaged app, then create a compressed disk image with the app and an Applications shortcut. Verify the image, upload `agent-canvas-macos-arm64.dmg` and its SHA-256 checksum to the matching release, and compare the public download with the checksum. Update the versioned README link before tagging.

## Next release

Before the performance pass, verify that three simultaneous permission requests appear in one chat card. Each decision must apply only to the displayed request, advance the counter, and leave the decision in chat history. The regression check is `npm test -- web/src/chat/approvalQueue.dom.test.ts`.

Also verify that a finished session's card uses the same word as its chat's closing divider. A conversation card must say Done, never "New reply". A turn handed to other sessions must say Delegated on both the card and the chat. Changelog it under Fixed. The regression check is `npm test -- web/src/cardState.test.ts`.
