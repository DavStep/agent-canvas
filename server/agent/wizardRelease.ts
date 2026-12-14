// The project's npm banner identifies the package even when the worker uses a worktree.
// The script emits these exact headings around its synchronous, checked release stages.
const entry = /^(?:cd\s+(?:"[^"$`]+"|'[^']+'|[\w./~-]+)\s*&&\s*)?(?:[\w./-]+\/)?npm (?:run|run-script) release(?::(?:production|play))?(?: --(?: [\w./:=+-]+)*)?$/;
const banner = /^> idle-wizard@\S+ release(?::(?:production|play))?(?:\s|$)/m;
const milestones = new Map([
  ['discord release-start notice', 'Post Discord start notice'],
  ['git push', 'Push to GitHub'], ['github release checks', 'Verify GitHub checks'],
  ['spacetimedb maincloud publish', 'Publish Maincloud'],
  ['cloudflare pages production deploy', 'Publish Cloudflare Pages'],
  ['vercel staged artifact deploy', 'Stage Vercel deployment'], ['vercel artifact promotion', 'Promote Vercel deployment'],
  ['discord dev-logs updates', 'Post Discord completion changelog'],
]);
const play = /^Google Play [\w.-]+ track upload and verification$/;

// Observe output only. An unlabelled heading still closes the preceding stage.
export const wizardRelease = {
  accepts: (command: string) => entry.test(command.trim()) && !/ (?:--dry-run|--help|-h)(?: |$)/.test(command),
  recognizes: (output: string) => banner.test(output),
  heading(line: string) {
    if (!line.startsWith('==> ')) return null;
    const stage = line.slice(4);
    return { title: milestones.get(stage) ?? (play.test(stage) ? 'Submit to Google Play' : undefined) };
  },
};
