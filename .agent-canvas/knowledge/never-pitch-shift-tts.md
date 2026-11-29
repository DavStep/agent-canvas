---
title: "Never pitch-shift text-to-speech voices"
tags: [voice, tts, speech, audio]
author: owner
source: seed
created: 2026-11-29
updated: 2026-11-29
pinned: false
---

Spoken replies keep the voice's own pitch (`pitch: 1`). Change only the speaking rate, and only slightly; do not pitch-shift or time-stretch audio to make a voice sound different. Pick a different voice instead (`web/src/voice/voices.ts`).
