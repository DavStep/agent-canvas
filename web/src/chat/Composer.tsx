// The message field: Enter sends, Shift+Enter breaks the line; images and files by paste, drop or
// the attach button; the provider's models and permission modes; Stop while a turn runs.
//
// Every chat's composer is drawn the same, after voicestage's call composer (github.com/snek-git/
// voicestage, used with permission; see NOTICE) in the owner's reference video's colours: a
// rounded box, a status line on top only when there is something to say (Working, Waiting for
// you, Listening), the field in monospace, the attach button and the pickers as chips on the
// left, and on the right a round grey microphone and a round white Send (Stop while a turn runs).
// The microphone dictates into the field (dictation.ts), or for the canvas agent starts a call;
// while it listens a light rises from the box's foot with the voice (ComposerGlow.tsx).
import { NoteHandoffContext, AttachedNote, noteImagesForSend } from '../notes/NoteHandoff.tsx';
import { withNote } from '../../../shared/noteHandoff.ts';
import { Markdown } from './Markdown.tsx';
import { ReplyChoice } from '../widgets/blocks/AnswerReplies.tsx';
import { PermissionsPicker } from '../safety/PermissionsPicker.tsx';
import { Picker } from './Picker.tsx';
import type { SafetyLevel } from '../../../shared/safety.ts';
import { useAgui } from '../agui/useAgui.tsx';
import { PredictedSuggestions, usePrediction } from '../agui/Predictive.tsx';
import { assignmentMessage } from '../../../shared/projectConversations.ts';
import { useModelPairs } from './useModelPairs.ts';
import { chooseProfile, profileModels, type Profile } from '../../../shared/modelPolicy.ts';
import { adapterPairs } from '../../../shared/acp.ts';
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { supportsSteering, effortLabel, type ChatState, type ImageRef, type ModelOption, type ModeOption, type SessionProvider } from '../../../shared/chat.ts';
import { withFiles, type FileRef } from '../../../shared/attachments.ts';
import { errorText } from '../preview/BrowserTab.tsx';
import { effortChoices, effortFor, visibleModels } from '../../../shared/settings.ts';
import { modelName, namedModels } from '../../../shared/modelLabel.ts';
import { useSettings } from '../settings.ts';
import { AttachButton, FileStrip, ImageStrip, useAttachmentInput } from './images.tsx';
import { ComposerGlow } from './ComposerGlow.tsx';
import { useComposerDictation } from './useComposerDictation.tsx';
import { composerDraft, type FailedSend } from './composerDraft.ts';

// A fill is a one-shot action, including if its source is still mounted when the chat reopens.
const noteActions = [
  ['Implement as in note', 'Implement the changes described in the attached note.'],
  ['Plan it first', 'Post a plan for the attached note using set_plan and wait for my review.'],
  ['Ask questions', 'Ask me the clarifying questions you need about the attached note.'],
] as const;
const appliedFills = new WeakSet<object>();

export { Picker } from './Picker.tsx';
export { admitAttachments, admitImages, IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES } from './images.tsx';

export function composerKey(e: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number }): 'send' | 'newline' | 'none' {
  if (e.key !== 'Enter') return 'none';
  // An input method (Japanese, Chinese…) uses Enter to pick its text: never send then.
  if (e.isComposing || e.keyCode === 229) return 'none';
  return e.shiftKey ? 'newline' : 'send';
}

/** Something to send, and nothing in the way. Blank text with no images is never sent. */
export function canSend(text: string, images: ImageRef[], blocked: string | null, files: FileRef[] = []): boolean {
  return blocked === null && (text.trim() !== '' || images.length > 0 || files.length > 0);
}

/** The thinking chip's mark: a small bulb, so its "Auto" never reads as the permissions chip's "Auto".
    The same in every composer (a chat, New session) and in Settings → Models. */
export function ThinkingIcon() {
  return (
    <svg className="think-icon" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.75a4.25 4.25 0 0 0-2.45 7.72c.55.4.95.95.95 1.6v.43h3v-.43c0-.65.4-1.2.95-1.6A4.25 4.25 0 0 0 8 1.75zM6.25 13.75h3.5" />
    </svg>
  );
}

export interface ComposerProps {
  draftId: string;
  suggestion: string | string[] | null;
  provider: SessionProvider;
  /** A start screen already resolved this backend's choices. */
  profiles?: Profile[] | null;
  /** The exact ACP login for this conversation. */
  acpAgent?: string;
  apiKeyAuth?: boolean;
  models: ModelOption[];
  model: string | null;
  effort?: string | null;
  modes: ModeOption[];
  mode: string;
  safety?: SafetyLevel;
  ownMode?: string | null;
  /** The permissions pick waits for the next turn (ChatState.modeNext). */
  modeNext?: { allowing: boolean } | null;
  turnProfile?: ChatState['turnProfile'];
  onSafety?(level: SafetyLevel): Promise<void>;
  running: boolean;
  queueInCodex?: boolean;
  waitForAnswer?: boolean;
  steeringUnavailable?: boolean;
  acpSteering?: boolean;
  /** Why sending is off (read only, provider banner), or null. */
  blocked: string | null;
  /** The placeholder while sending is off ("Read-only — open in Terminal to reply"); "Sending is
      off" when not given. */
  offHint?: string;
  /** Who the field writes to, when that is not simply the provider ("the canvas agent"). */
  name?: string;
  /** A text to put in the field and the caret after it (an example prompt pressed). A new object
      fills again, even with the same text. `append`: added after what the field holds (an open
      thread dropped in), not in its place. */
  fill?: { text: string; append?: boolean } | null;
  autoFocus: boolean;
  onSend(text: string, images: ImageRef[], noteId?: string, delivery?: 'queue' | 'steer'): Promise<string | void>;
  onStop(): Promise<void>;
  /** The model and thinking this chat is bound to (a project orchestrator's): both chips show it and
      cannot be changed here. */
  fixedModel?: { model: string; effort?: string | null };
  editor?: ReturnType<typeof composerDraft>;
  onModel(model: string): Promise<void>;
  onMode(mode: string): Promise<void>;
  /** Drawn before the send button in place of dictation: the canvas agent's call button
      (voice/CallLayer.tsx MicButton). */
  mic?: ReactNode;
  /** A project orchestrator's "Worker" picker (ProjectRouting.tsx), after the permissions. */
  worker?: ReactNode;
  /** The field's placeholder when it is not "Message <name>…" ("Ask the canvas agent…"). */
  placeholder?: string;
  /** The session is waiting for the owner (a question or a permission): the status line says so. */
  waiting?: boolean;
  /** The canvas agent's composer: the screen previews what is being typed (web/src/agui/predict.ts). */
  predictive?: boolean;
  /** Attached to the top of the box: the questions waiting on the owner (QuestionComposer.tsx). */
  attachment?: ReactNode;
}

const FIXED_TITLE = 'Use Switch orchestrator to choose another model.';

export type ComposerStatus = { word: string; tone: 'live' | 'needs' } | null;

/** The status line over the field: hidden when there is nothing to say. */
export function composerStatus(s: { listening: boolean; running: boolean; waiting: boolean }): ComposerStatus {
  if (s.listening) return { word: 'Listening', tone: 'live' };
  if (s.waiting) return { word: 'Waiting for you', tone: 'needs' };
  if (s.running) return { word: 'Working', tone: 'live' };
  return null;
}

export function Composer(p: ComposerProps) {
  const editor = useMemo(() => p.editor ?? composerDraft(p.draftId), [p.editor, p.draftId]);
  const { draft, pending: sending, failed } = useSyncExternalStore(editor.subscribe, editor.read);
  const { text, images, files } = draft;
  const board = useContext(NoteHandoffContext);
  const note = draft.noteId ? board?.find(draft.noteId) : undefined;
  const choices = !note && Array.isArray(p.suggestion) ? p.suggestion : [];
  const [picked, setPicked] = useState('');
  const index = Math.max(0, choices.indexOf(picked));
  const suggestion = note ? noteActions[0][1] : Array.isArray(p.suggestion) ? choices[index] : p.suggestion;
  const setText = (value: string) => editor.edit({ text: value });
  const [dismissed, setDismissed] = useState<string | null>(null);
  const agui = useAgui();
  usePrediction(text, p.predictive === true);
  const shown = useSettings();
  const provider = p.provider;
  const pairs = provider === 'acp' ? adapterPairs(shown?.acpAgents.find(a => a.id === p.acpAgent)) : provider;
  const live = useModelPairs(p.fixedModel || p.profiles !== undefined ? null : pairs, p.acpAgent, shown, p.apiKeyAuth);
  const profiles = p.profiles === undefined ? live : p.profiles;
  // The allowed pairs drawn as the New session dialog draws them: a Model chip, then a Thinking chip
  // with the levels allowed for that model.
  const pairModels = useMemo(() => profiles?.length && pairs
    ? profileModels(profiles, chooseProfile(pairs, profiles, shown?.defaults[pairs]).effort) : [], [profiles, pairs, shown]);
  const selected = pairModels.find(m => m.id === p.model);
  const pairModel = selected?.id ?? null;
  const pairEfforts = effortChoices(selected);
  // The ACP adapters take a model and thinking pick at once; Claude and Codex start the next
  // turn with it, so the chip picked while a turn runs says so until that turn ends.
  const [changingModel, setChangingModel] = useState(false);
  const pickModel = (value: string) => {
    setChangingModel(true);
    setError(null);
    run(p.onModel(value).finally(() => setChangingModel(false)));
  };
  const pickPairModel = (model: string) => {
    const effort = effortFor(pairModels.find(m => m.id === model), p.effort ?? null);
    if (effort !== null) pickModel(`${model}|${effort}`);
  };
  const current = p.running ? p.turnProfile : null;
  const modelLabel = (id: string | null) => pairModels.find(m => m.id === id)?.label ?? (id ? modelName(provider, id) : 'Default');
  const thinking = pairEfforts.find(e => e.id === (p.effort ?? ''))?.label ?? (p.effort ? effortLabel(p.effort) : 'Default');
  const nextModel = current && current.model !== p.model
    ? `Model changes from ${modelLabel(current.model)} to ${modelLabel(p.model)} next turn.` : undefined;
  const nextThinking = current && current.effort !== (p.effort ?? null)
    ? `Thinking changes from ${current.effort ? effortLabel(current.effort) : 'Default'} to ${thinking} next turn.` : undefined;
  const [changingSafety, setChangingSafety] = useState(false);
  const changing = changingSafety || changingModel;
  const modelOff = changing || sending || p.blocked !== null || !!p.queueInCodex;
  const attach = useAttachmentInput(p.blocked !== null, images, files,
    update => editor.edit({ images: update(editor.read().draft.images) }),
    update => editor.edit({ files: update(editor.read().draft.files) }));
  const { error, setError } = attach;
  const field = useRef<HTMLTextAreaElement>(null);
  const ready = (note ? p.blocked === null : !draft.noteId && canSend(text, images, p.blocked, files)) && !sending && !changing && !attach.reading;
  const name = draft.worker ? draft.worker.label + ' worker' : p.name ?? (p.provider === 'codex' ? 'Codex' : p.provider === 'acp' ? 'ACP agent' : 'Claude');

  const dictation = useComposerDictation({ field, onText: setText, onError: setError, disabled: p.blocked !== null, enabled: p.mic === undefined });
  const status = composerStatus({ listening: dictation.listening, running: p.running, waiting: !!p.waiting || !!p.waitForAnswer });

  const ghost = !text && !images.length && !files.length && !sending && !failed.length && !attach.reading
    && !dictation.listening && p.blocked === null && shown?.composerSuggestions !== false && dismissed !== suggestion
    ? suggestion : null;

  // Only when the chat opens: later changes of autoFocus must not pull focus.
  const focusOnOpen = useRef(p.autoFocus);
  useEffect(() => { if (focusOnOpen.current) field.current?.focus({ preventScroll: true }); }, []);

  // An example prompt replaces what the field holds, ready to be finished or sent.
  const fill = p.fill ?? null;
  useEffect(() => {
    if (fill === null || appliedFills.has(fill)) return;
    appliedFills.add(fill);
    const el = field.current;
    const before = fill.append ? (el?.value ?? '').trimEnd() : '';
    const next = before === '' ? fill.text : `${before}\n\n${fill.text}`;
    setText(next);
    if (!el) return;
    el.focus();
    // After the render that shows the text, so the caret lands at its end.
    requestAnimationFrame(() => el.setSelectionRange(next.length, next.length));
  }, [fill]);

  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const working = (p.running || p.waitForAnswer) && !p.queueInCodex;
  const queueOnly = (p.waitForAnswer ?? p.waiting) || !supportsSteering(provider, p) || !!draft.worker;
  const shortcut = mac ? '⌘Enter' : 'Ctrl+Enter';
  const send = async (retry?: FailedSend, instruction?: string, queue = false) => {
    const delivery = queue || retry?.queued || (working && (queueOnly || retry?.draft.worker)) ? 'queue' : working ? 'steer' : undefined;
    if (changing || p.blocked !== null || attach.reading || editor.read().pending) return;
    if (instruction) editor.edit({ text: [editor.read().draft.text.trimEnd(), instruction].filter(Boolean).join('\n\n') });
    const sent = editor.begin(retry);
    if (!sent) return;
    dictation.stop();
    field.current?.focus({ preventScroll: true });
    setDismissed(null);
    setError(null);
    try {
      if (p.predictive) agui?.ghost.clear(true);
      const source = sent.noteId ? board?.find(sent.noteId) : undefined;
      if (sent.noteId && !source) throw new Error('The attached note is no longer on the board.');
      const body = source ? withNote(sent.text, source) : sent.text;
      const attachments = source ? [...await noteImagesForSend(source), ...sent.images] : sent.images;
      const message = withFiles(p.provider, body, sent.files);
      const prompt = sent.worker ? assignmentMessage(sent.worker, message) : message;
      const session = delivery ? await p.onSend(prompt, attachments, source?.id, delivery)
        : await p.onSend(prompt, attachments, ...(source ? [source.id] as const : []));
      editor.confirm(session);
    } catch (err) {
      editor.reject(sent, errorText(err), delivery === 'queue');
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (ghost && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey &&
        (e.key === 'Escape' || e.key === 'Tab' || e.key === 'ArrowRight')) {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(ghost);
      if (e.key !== 'Escape') setText(ghost);
      return;
    }
    if (e.key === 'Escape') {
      // A preview goes first; the next Esc leaves the field.
      if (p.predictive && agui?.ghost.get()) { e.preventDefault(); e.stopPropagation(); agui.ghost.clear(false); return; }
      e.currentTarget.blur(); return;
    }
    const action = composerKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode });
    if (action === 'send') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void send(undefined, undefined, !!working && (mac ? e.metaKey : e.ctrlKey));
    }
  };

  const run = (call: Promise<void>) => { call.catch((err: unknown) => setError(errorText(err))); };

  return (
    <div className="composer-wrap">
      {draft.noteId && <section className="cp-note" aria-label="Attached note">
        <AttachedNote note={note} onRemove={() => editor.edit({ noteId: undefined })} />
        {note && <div className="wk-buttons">{noteActions.map(([label, instruction], i) =>
          <ReplyChoice key={label} label={label} primary={i === 0} disabled={!ready} onPick={() => void send(undefined, instruction)} />)}</div>}
      </section>}
      {p.predictive && <PredictedSuggestions onPick={() => setText('')} />}
      {p.attachment}
      <div className={`composer${p.blocked !== null ? ' is-blocked' : ''}${dictation.listening ? ' is-listening' : ''}`} onDragOver={attach.onDragOver} onDrop={attach.onDrop}>
        <ComposerGlow active={dictation.listening} />
        {status && (
          <div className={`cp-status cp-delivery is-${status.tone}`}>
            <span role="status" data-testid="composer-status">
              <span className="cp-dot" aria-hidden="true" />{status.word}
            </span>
            {working && p.blocked === null && <div className="cp-actions">
              {queueOnly ? <span>{p.waitForAnswer ? 'After your answer' : 'Next turn only'}</span> :
                <button type="button" disabled={!ready} aria-label="Steer" aria-keyshortcuts="Enter"
                  title="Send into this turn (Enter)" onClick={() => void send()}>Steer <kbd>Enter</kbd></button>}
              <button type="button" disabled={!ready} aria-label="Queue" aria-keyshortcuts={`${queueOnly ? 'Enter ' : ''}${mac ? 'Meta' : 'Control'}+Enter`}
                title={`Send as a separate turn (${shortcut})`} onClick={() => void send(undefined, undefined, true)}>
                Queue <kbd>{queueOnly ? 'Enter' : shortcut}</kbd></button>
            </div>}
          </div>
        )}
        <ImageStrip images={images} label="Images to send" onRemove={attach.remove} />
        <FileStrip files={files} label="Files to send" onRemove={attach.removeFile} />
        <div className={ghost && choices.length ? 'cp-preview-field' : undefined}>
          {ghost && choices.length > 0 && <div className="cp-suggestion" aria-hidden="true" inert><Markdown text={ghost} /></div>}
          <textarea
            ref={field}
            className="cp-field"
            rows={2}
            value={text}
            aria-description={ghost ? `Suggested message: ${ghost} — Tab or Right Arrow accepts. Escape dismisses.` : undefined}
            placeholder={(ghost && choices.length ? '' : ghost) ?? (p.blocked !== null ? p.offHint ?? 'Sending is off' : p.queueInCodex ? 'Queue a message in Codex…' : p.placeholder ?? `Message ${name}…`)}
            aria-label={`Message ${name}`}
            disabled={p.blocked !== null}
            onChange={e => dictation.edit(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={attach.onPaste}
          />
        </div>
        {ghost && choices.length > 0 && <div className="cp-suggestion-actions">
          <button type="button" className="cp-chip" onClick={() => { setText(ghost); field.current?.focus(); }}>Use suggestion</button>
          {choices.length > 1 && <button type="button" className="cp-chip" aria-label="Next suggestion"
            onClick={() => setPicked(choices[(index + 1) % choices.length]!)}>{index + 1} of {choices.length} ›</button>}
        </div>}
        {failed.map((f, index) => <div className="cp-error" role="alert" key={index}>
          Not sent{f.draft !== draft && ` · ${f.draft.text.slice(0, 80) || f.draft.files[0]?.name || 'Image attachment'}`} · {f.reason}{' '}
          <button type="button" className="t-btn outline" disabled={changing || sending || p.blocked !== null || !!attach.reading} onClick={() => void send(f)}>Retry</button>
        </div>)}
        {error !== null && <div className="cp-error" role="status">{error}</div>}
        <div className="cp-bar">
          <AttachButton disabled={p.blocked !== null || attach.full} onClick={attach.pick} />
          {attach.pickerInput}
          {/* Always the same three chips as New session: model, thinking, permissions. */}
          {p.fixedModel ? <>
            <Picker label="Model" value="" options={[]} display={modelName(provider, p.fixedModel.model)} disabled title={FIXED_TITLE} onChange={() => {}} />
            <Picker label="Thinking" icon={<ThinkingIcon />} value="" options={[]} display={p.fixedModel.effort ? effortLabel(p.fixedModel.effort) : 'Default'} disabled title={FIXED_TITLE} onChange={() => {}} />
          </> : profiles ? <>
            <Picker label="Model" value={pairModel ?? ''} options={pairModels} display={pairModel ? undefined : p.model ? modelName(provider, p.model) : 'Model'}
              nextTurn={nextModel}
              disabled={modelOff || pairModels.length === 0} onChange={pickPairModel} />
            <Picker label="Thinking" icon={<ThinkingIcon />} title={`Thinking: ${thinking}`} value={p.effort ?? ''} options={pairEfforts} display={thinking}
              nextTurn={nextThinking}
              disabled={modelOff || pairModel === null} onChange={effort => pickModel(`${pairModel}|${effort}`)} />
          </> : p.models.length > 0 && p.model !== null && <>
            <Picker label="Model" value={p.model} options={namedModels(p.provider, visibleModels(p.models, p.provider === 'acp' ? null : shown?.shownModels[p.provider], p.model))} disabled={modelOff}
              onChange={v => pickModel(v)} />
            <Picker label="Thinking" icon={<ThinkingIcon />} value="" options={[]} display={p.effort ? effortLabel(p.effort) : 'Default'} disabled
              title="This agent has no thinking levels to choose" onChange={() => {}} />
          </>}
          <PermissionsPicker key={p.draftId} provider={provider} modes={p.modes} mode={p.mode} level={p.safety} own={p.ownMode} next={p.modeNext} adapter={provider === 'acp' ? pairs : null}
            disabled={modelOff || !p.onSafety || (provider === 'acp' && !shown)} onMode={v => run(p.onMode(v))}
            onSafety={level => {
              if (!p.onSafety) return;
              setChangingSafety(true);
              setError(null);
              run(p.onSafety(level).finally(() => setChangingSafety(false)));
            }} />
          {p.worker}
          <span className="cp-end">
            {p.mic ?? dictation.button}
            {p.running && (
              <button type="button" className="cp-round send is-stop" aria-label="Stop" onClick={() => run(p.onStop())}>
                <svg className="i" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="4.5" y="4.5" width="7" height="7" rx="1.5" /></svg>
              </button>
            )}
            {!working && (
              <button type="button" className={`cp-round send${ready ? ' is-ready' : ''}`} aria-label={p.queueInCodex ? "Queue message" : "Send"} disabled={!ready} onClick={() => void send()}>
                <svg className="i" width="16" height="16" viewBox="0 0 16 16" style={{ strokeWidth: 2 }} aria-hidden="true"><path d="M8 13V3.5M4 7.5l4-4 4 4" /></svg>
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
