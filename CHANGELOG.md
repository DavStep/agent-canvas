# Changelog

## [0.0.1] - 2026-12-01

### Added

- A daily Process reports note compares the last two weeks of coordination costs, assignment counts and wait times. Reports expire after 14 days. Editing or duplicating a report keeps a copy.
- GitHub Releases now carry the same notes as this changelog. Publication checks the author and committer of each new commit for a GitHub noreply address.

### Changed

- The app starts a new version series. Every install advances the version and build number. The Update popover and macOS installer recognize legacy builds as older.
- Changing a running chat’s permissions now applies the change where the provider supports it. The menu shows when a change takes effect on the next turn.
- The chat dock slides in from the right. Only the planet that opened it fades, and the transition respects Reduce Motion.

### Fixed

- Repeated assignment requests reuse the original result. Retrying a cancelled or failed assignment reports its status, and adding instructions to a queued brief preserves its existing contents.
- Sessions stay in their project when a shell enters its internal knowledge folder. Existing stray zones are cleaned up when the board loads.
- Request globes rotate together and open the original message without moving the corner planet.

## [0.0.0] - 2026-12-01

Baseline at the final legacy release, v0.2.43. It already includes project Run targets with a zoom-independent picker, side-by-side text and pictures in notes, rotating orchestrator globes and the Sessions sidebar curve fix.
