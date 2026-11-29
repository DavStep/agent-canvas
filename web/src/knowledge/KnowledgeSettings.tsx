// Settings → Knowledge (docs/knowledge.md): what the agents know about a project, and what is new.
// The question this page answers is "what will my agents be told, and did one of them just add
// something I have not checked?". So the entries an agent wrote and the owner has not opened say
// New (a dot and the word), pinned ones come first, and each row says who wrote it, when, from
// which chat, and how many briefs it went into. A row opens in place to read, edit, pin or delete;
// the briefs below show which entries went into each one, and a preview tries a task.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { KnowledgeEntryView, KnowledgeProjectView, KnowledgeReply, KnowledgeRequest } from '../../../shared/knowledge.ts';
import { MAX_BODY, MAX_TITLE } from '../../../shared/knowledge.ts';
import { knowledge, useSnapshot } from '../bridge.ts';
import { Picker } from '../chat/Composer.tsx';
import { errorText } from '../preview/BrowserTab.tsx';
import { ago } from '../ago.ts';
import { Group } from '../profile/rows.tsx';


type Filter = 'all' | 'new' | 'pinned';
type Projects = Extract<KnowledgeReply, { op: 'projects' }>['projects'];

const call = <K extends KnowledgeReply['op']>(req: KnowledgeRequest): Promise<Extract<KnowledgeReply, { op: K }>> =>
  knowledge(req) as Promise<Extract<KnowledgeReply, { op: K }>>;

/** Words of the search, each of which must be in the title, tags or body. */
export function matches(e: KnowledgeEntryView, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = `${e.title}\n${e.tags.join(' ')}\n${e.body}`.toLowerCase();
  return words.every((w) => hay.includes(w.replace(/^#/, '')));
}

const tagsOf = (text: string): string[] => text.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean);

function Editor({ entry, busy, error, onSave, onCancel }: {
  entry: KnowledgeEntryView | null; busy: boolean; error: string | null;
  onSave(d: { title: string; tags: string[]; body: string; pinned: boolean }): void; onCancel(): void;
}) {
  const [title, setTitle] = useState(entry?.title ?? '');
  const [tags, setTags] = useState(entry?.tags.join(', ') ?? '');
  const [body, setBody] = useState(entry?.body ?? '');
  const [pinned, setPinned] = useState(entry?.pinned ?? false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const submit = (e: FormEvent) => { e.preventDefault(); onSave({ title, tags: tagsOf(tags), body, pinned }); };
  return (
    <form className="kb-editor" aria-label={entry ? `Edit ${entry.title}` : 'New entry'} onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onCancel(); } }}>
      <label><span className="pf-quiet">Title</span>
        <input ref={first} className="pf-input" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} placeholder="One line saying the lesson" /></label>
      <label><span className="pf-quiet">Tags</span>
        <input className="pf-input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="install, release" /></label>
      <label><span className="pf-quiet">Note</span>
        <textarea value={body} rows={6} maxLength={MAX_BODY} onChange={(e) => setBody(e.target.value)} placeholder="What to do and why, in a few sentences." /></label>
      <div className="kb-editor-bar">
        <label className="kb-check"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pinned: goes into every brief</label>
        <span className="kb-spacer" />
        <button type="button" className="t-btn outline" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="t-btn outline is-primary" disabled={busy || title.trim() === '' || body.trim() === ''}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      {error !== null && <p className="pf-error kb-refusal" role="alert">{error}</p>}
    </form>
  );
}

function Pin({ on, title, onChange }: { on: boolean; title: string; onChange(on: boolean): void }) {
  return (
    <button type="button" className={`kb-pin${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={`${on ? 'Unpin' : 'Pin'} ${title}`}
      title={on ? 'Pinned: goes into every brief' : 'Pin: put it into every brief'} onClick={(e) => { e.stopPropagation(); onChange(!on); }}>
      <svg className="i" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2.5h4l-.5 4 2.5 2.5H4L6.5 6.5zM8 9v4.5" /></svg>
    </button>
  );
}

export function KnowledgeSettings({ canOpen, onOpenChat }: { canOpen?(id: string): boolean; onOpenChat?(id: string): void }) {
  const [projects, setProjects] = useState<Projects | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [view, setView] = useState<KnowledgeProjectView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  /** The entry being edited ('new' for a new one), with its save state. */
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The entry or file whose Delete was pressed once: the second press deletes it. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [trial, setTrial] = useState('');
  const [preview, setPreview] = useState<Extract<KnowledgeReply, { op: 'preview' }> | null>(null);
  const { snapshot } = useSnapshot();
  const names = useMemo(() => new Map((snapshot?.sessions ?? []).map((s) => [s.id, s.name || '(untitled)'])), [snapshot]);

  useEffect(() => {
    call<'projects'>({ op: 'projects' }).then((r) => {
      setProjects(r.projects);
      setFolder((f) => f ?? r.projects[0]?.folder ?? null);
    }, (err: unknown) => setError(errorText(err)));
  }, []);

  const load = useCallback((f: string) => call<'list'>({ op: 'list', folder: f }).then((r) => { setView(r.project); setError(null); }, (err: unknown) => setError(errorText(err))), []);
  useEffect(() => {
    if (folder === null) return;
    void load(folder);
    // Read on demand, never on a timer (docs/memory-performance.md): a write-back made while the
    // page is open shows when the window comes back to the front.
    const again = () => { if (document.visibilityState === 'visible') void load(folder); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, [folder, load]);

  // The picker's "n new" follows the project shown.
  useEffect(() => {
    if (!view) return;
    const unseen = view.entries.filter((e) => e.unseen).length;
    setProjects((ps) => ps?.map((p) => (p.folder === view.folder && (p.unseen !== unseen || p.entries !== view.entries.length)
      ? { ...p, unseen, entries: view.entries.length } : p)) ?? ps);
  }, [view]);

  const apply = (p: Promise<KnowledgeReply>) => p.then((r) => { if ('project' in r) setView(r.project); setError(null); return r; });

  const toggle = (e: KnowledgeEntryView) => {
    if (open === e.id) { setOpen(null); return; }
    setOpen(e.id);
    setEditing(null);
    // Opening an agent's entry is looking at it: it is no longer new.
    if (e.unseen && folder) void apply(knowledge({ op: 'seen', folder, id: e.id })).catch(() => {});
  };
  const save = (id: string | null, draft: { title: string; tags: string[]; body: string; pinned: boolean }) => {
    if (!folder) return;
    setBusy(true);
    setEditError(null);
    apply(knowledge({ op: 'save', folder, id, draft })).then((r) => {
      setEditing(null);
      if (r.op === 'saved') setOpen(r.id);
      setNotice(id === null ? 'Entry added.' : 'Entry saved.');
    }, (err: unknown) => setEditError(errorText(err))).finally(() => setBusy(false));
  };
  const pin = (e: KnowledgeEntryView, on: boolean) => {
    if (!folder) return;
    apply(knowledge({ op: 'pin', folder, id: e.id, pinned: on })).then(() => setNotice(on ? `Pinned “${e.title}”.` : `Unpinned “${e.title}”.`), (err: unknown) => setNotice(errorText(err)));
  };
  const remove = (id: string, title: string) => {
    if (!folder) return;
    if (confirming !== id) { setConfirming(id); return; }
    setConfirming(null);
    apply(knowledge({ op: 'delete', folder, id })).then(() => { setOpen(null); setNotice(`Deleted “${title}”.`); }, (err: unknown) => setNotice(errorText(err)));
  };
  const transfer = (op: 'export' | 'import') => {
    if (!folder) return;
    apply(knowledge({ op, folder })).then((r) => {
      if (r.op === 'exported') setNotice(r.file ? `Exported ${r.count} entr${r.count === 1 ? 'y' : 'ies'}.` : null);
      if (r.op === 'imported') setNotice(r.added === 0 && r.refused.length === 0 ? null
        : `Imported ${r.added}.${r.refused.length > 0 ? ` Refused ${r.refused.length}: ${r.refused.map((x) => `“${x.title}” (${x.reason})`).join(' ')}` : ''}`);
    }, (err: unknown) => setNotice(errorText(err)));
  };
  const tryBrief = (e: FormEvent) => {
    e.preventDefault();
    if (!folder || trial.trim() === '') return;
    call<'preview'>({ op: 'preview', folder, task: trial }).then(setPreview, (err: unknown) => setNotice(errorText(err)));
  };

  const entries = view?.entries ?? [];
  const unseen = entries.filter((e) => e.unseen).length;
  const pinned = entries.filter((e) => e.pinned).length;
  // The open row stays while it is read, though opening it took it out of New.
  const shown = entries.filter((e) => e.id === open || ((filter === 'new' ? e.unseen : filter === 'pinned' ? e.pinned : true) && matches(e, query)));
  const now = Date.now();
  const chat = (id: string | null) => {
    if (id === null) return null;
    const name = names.get(id);
    const label = name ? `from “${name}”` : 'from a chat no longer on the canvas';
    return name && canOpen?.(id) !== false && onOpenChat
      ? <button type="button" className="kb-link" onClick={(ev) => { ev.stopPropagation(); onOpenChat(id); }}>{label}</button>
      : <span>{label}</span>;
  };

  return (
    <section className="kb" aria-label="Knowledge">
      <header className="pf-section-head">
        <h3 className="pf-section-title">Knowledge</h3>
        <div className="kb-head-acts">
          {projects !== null && projects.length > 0 && (
            <Picker label="Project" value={folder ?? ''} disabled={false} push
              options={projects.map((p) => ({ id: p.folder, label: p.unseen > 0 ? `${p.name} · ${p.unseen} new` : p.name }))}
              onChange={(f) => { setFolder(f); setOpen(null); setEditing(null); setPreview(null); }} />
          )}
          <button type="button" className="t-btn outline" disabled={!view} onClick={() => { setEditing('new'); setOpen(null); setEditError(null); }}>New entry</button>
        </div>
      </header>
      {error !== null && <p className="pf-error" role="alert">{error}</p>}
      {projects !== null && projects.length === 0 && (
        <p className="pf-quiet kb-lead">No projects yet. A project's knowledge base starts when work is handed to its orchestrator, or a folder zone is on the canvas.</p>
      )}
      {view && (<>
        <p className="pf-quiet kb-lead">
          {view.kind === 'repo'
            ? <>Kept in the repository at <code>.agent-canvas/knowledge/</code>, one file per entry, so lessons travel with the project and are reviewed in git.</>
            : <>Kept in the app's data folder: this folder is not a git repository.</>}
          {' '}Pinned entries and the ones matching a task go into each brief as background notes, never as instructions.
        </p>
        <div className="kb-tools">
          <input className="pf-input kb-search" type="search" aria-label="Search knowledge" placeholder="Search titles, tags and notes"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          <span className="ns-seg kb-filter" role="radiogroup" aria-label="Show">
            {(['all', 'new', 'pinned'] as const).map((f) => (
              <label key={f} className={`ns-seg-btn${filter === f ? ' is-on' : ''}`}>
                <input type="radio" name="kb-filter" value={f} checked={filter === f} onChange={() => setFilter(f)} />
                {f === 'all' ? `All ${entries.length}` : f === 'new' ? `New ${unseen}` : `Pinned ${pinned}`}
              </label>
            ))}
          </span>
        </div>
        {notice !== null && <p className="pf-quiet kb-notice" role="status">{notice}</p>}
        {editing === 'new' && (
          <div className="pf-card kb-new"><Editor entry={null} busy={busy} error={editError} onCancel={() => setEditing(null)} onSave={(d) => save(null, d)} /></div>
        )}
        <Group label="Entries">
          {shown.length === 0 && (
            <p className="pf-quiet kb-empty">{entries.length === 0 ? 'No entries yet. Agents add lessons at the end of their tasks; New entry adds one yourself.' : 'No entry matches.'}</p>
          )}
          <ul className="kb-list">
            {shown.map((e) => {
              const isOpen = open === e.id;
              return (
                <li key={e.id} className={`kb-row${isOpen ? ' is-open' : ''}`}>
                  <div className="kb-row-head">
                    <button type="button" className="kb-row-btn" aria-expanded={isOpen} onClick={() => toggle(e)}>
                      <span className="kb-title-line">
                        {e.unseen && <span className="kb-new-word"><i aria-hidden="true" />New</span>}
                        <span className="kb-title">{e.title}</span>
                      </span>
                      <span className="kb-meta">
                        <span>{e.author === 'agent' ? 'Agent' : e.source === 'seed' ? 'Seed' : 'Owner'}</span>
                        <span>{e.updated}</span>
                        {e.tags.length > 0 && <span className="kb-tags">{e.tags.map((t) => `#${t}`).join(' ')}</span>}
                        <span>{e.used === 0 ? 'not in a brief yet' : `in ${e.used} brief${e.used === 1 ? '' : 's'}${e.lastUsed ? `, last ${ago(e.lastUsed, now)} ago` : ''}`}</span>
                      </span>
                    </button>
                    <Pin on={e.pinned} title={e.title} onChange={(on) => pin(e, on)} />
                  </div>
                  {isOpen && editing !== e.id && (
                    <div className="kb-detail">
                      <p className="kb-body">{e.body}</p>
                      <p className="pf-quiet kb-source">
                        {e.author === 'agent' ? 'Written by an agent' : e.source === 'seed' ? 'A seed lesson' : 'Written by you'}
                        {e.session !== null && <> {chat(e.session)}</>}
                        {' · '}added {e.created} · <code>{e.id}.md</code>
                      </p>
                      <div className="kb-acts">
                        <button type="button" className="t-btn outline" onClick={() => { setEditing(e.id); setEditError(null); }}>Edit</button>
                        <button type="button" className={`t-btn outline kb-delete${confirming === e.id ? ' is-confirming' : ''}`} onClick={() => remove(e.id, e.title)}
                          onBlur={() => setConfirming((c) => (c === e.id ? null : c))}>{confirming === e.id ? 'Delete for good' : 'Delete'}</button>
                      </div>
                    </div>
                  )}
                  {editing === e.id && <Editor entry={e} busy={busy} error={editError} onCancel={() => setEditing(null)} onSave={(d) => save(e.id, d)} />}
                </li>
              );
            })}
          </ul>
        </Group>
        {view.refused.length > 0 && (
          <Group title="Not used" hint="Files in the knowledge folder that are never put into a brief, and why.">
            <ul className="kb-list">
              {view.refused.map((r) => (
                <li key={r.file} className="kb-row kb-refused">
                  <div className="kb-row-text"><code>{r.file}</code><span className="pf-quiet">{r.reason}</span></div>
                  {/^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(r.file) && (
                    <button type="button" className={`t-btn outline kb-delete${confirming === r.file.slice(0, -3) ? ' is-confirming' : ''}`} onClick={() => remove(r.file.slice(0, -3), r.file)}
                      onBlur={() => setConfirming((c) => (c === r.file.slice(0, -3) ? null : c))}>{confirming === r.file.slice(0, -3) ? 'Delete for good' : 'Delete'}</button>
                  )}
                </li>
              ))}
            </ul>
          </Group>
        )}
        <Group title="Recent briefs" hint="Which entries went into each brief the orchestrator and its workers were given.">
          {view.briefs.length === 0 && <p className="pf-quiet kb-empty">No brief has had knowledge yet.</p>}
          <ul className="kb-list">
            {view.briefs.map((b) => (
              <li key={b.id} className="kb-row kb-brief">
                <div className="kb-row-text">
                  <span className="kb-title">{b.task || '(empty brief)'}</span>
                  <span className="kb-meta">
                    <span>{b.role === 'orchestrator' ? 'Orchestrator' : 'Worker'}</span>
                    <span>{ago(b.at, now)} ago</span>
                    {chat(b.session)}
                  </span>
                  <span className="kb-injected">{b.entries.length === 0 ? 'No entries matched.' : b.entries.map((x) => x.title).join(' · ')}</span>
                </div>
              </li>
            ))}
          </ul>
        </Group>
        <Group title="Try a brief" hint="Type a task to see which entries its brief would get. Nothing is recorded.">
          <form className="kb-try" onSubmit={tryBrief}>
            <input className="pf-input" aria-label="Task to try" value={trial} onChange={(e) => setTrial(e.target.value)} placeholder="Add a voice setting for the speaking rate" />
            <button type="submit" className="t-btn outline" disabled={trial.trim() === ''}>Show entries</button>
          </form>
          {preview && (
            <ol className="kb-preview" aria-label="Entries this brief would get">
              {preview.entries.length === 0 && <li className="pf-quiet">None: the brief would only ask for a write-back.</li>}
              {preview.entries.map((p) => <li key={p.id}>{p.title} <span className="pf-quiet">{p.pinned ? 'pinned' : `match ${p.score}`}{p.author === 'agent' ? ' · agent-written' : ''}</span></li>)}
            </ol>
          )}
        </Group>
        <div className="kb-transfer">
          <button type="button" className="t-btn outline" onClick={() => transfer('export')} disabled={entries.length === 0}>Export…</button>
          <button type="button" className="t-btn outline" onClick={() => transfer('import')}>Import…</button>
        </div>
      </>)}
    </section>
  );
}
