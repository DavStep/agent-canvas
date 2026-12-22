import { BackendPicker, type BackendMenu } from '../agent/BackendPicker.tsx';
import { AGENT_CONNECTIONS, parseBackendKey, providerOf } from '../../../shared/agentConnection.ts';
import { Creature, ProviderDot } from '../creature/Creature.tsx';
// The canvas agent's panel before a conversation exists (or after "New conversation"): the same
// docked panel a chat uses, holding one line on what the agent does, example prompts that fill
// the message field, and the chat's own composer, whose send starts the agent's session.
import { useState, type CSSProperties } from 'react';
import { useModelPairs } from '../chat/useModelPairs.ts';
import { chooseProfile, profileId } from '../../../shared/modelPolicy.ts';
import { useSettings } from '../settings.ts';
import type { ImageRef } from '../../../shared/chat.ts';
import { maxPanelWidth } from '../chat/panelWidth.ts';
import { PanelHeader } from '../chat/PanelHeader.tsx';
import { orchestratorTitle } from '../briefing.ts';
import { Composer } from '../chat/Composer.tsx';
import { PanelEdge } from '../chat/PanelEdge.tsx';
import { AGENT_LEAD, AGENT_PROMPTS, agentBlocked, agentMeta, type AgentInfo } from './agent.ts';
import { AgentThreads } from './AgentThreads.tsx';
import { IdleGlobe } from './IdleGlobe.tsx';
import { NEW_THREAD } from './threadTitle.ts';
import type { AgentRequest } from '../../../shared/agentRequests.ts';
import type { AgentThread } from '../../../shared/types.ts';
import { useCallApi, useCallState } from '../voice/useCall.tsx';
import type { ZoneLayout } from '../../../shared/types.ts';
import { zoneHue } from '../components/ZoneMark.tsx';
import { AGENT_PLACEHOLDER, CallLayer, MicButton } from '../voice/CallLayer.tsx';

const nothing = (): Promise<void> => Promise.resolve();

export interface AgentStartProps {
  /** Whether the agent can run and what it is connected to; null while asking. */
  info: AgentInfo | null;
  project?: ZoneLayout;
  /** Sends the first message: starts the agent's session, and the panel moves to its chat. */
  onStart(text: string, images: ImageRef[], profile?: string, noteId?: string): Promise<string>;
  /** The agent's threads, for the title's menu; picking one opens it. */
  backends?: BackendMenu;
  onRequest?(task: AgentRequest): void;
  requests?: readonly AgentRequest[];
  threads?: readonly AgentThread[];
  onPickThread?(id: string): void;
  now?: number;
  /** Opens where the agent's account is signed in (Settings), for the notice when it cannot run. */
  onLogIn?(): void;
  onClose(): void;
  panelWidth: number | null;
  onPanelResize(width: number | null, done: boolean): void;
  /** Closed already and only playing its exit (useLingering). */
  closing?: boolean;
}

export function AgentStart({ info, project, onStart, backends, threads, requests, onRequest, onPickThread, now, onLogIn, onClose, panelWidth, onPanelResize, closing }: AgentStartProps) {
  const [fill, setFill] = useState<{ text: string } | null>(null);
  const settings = useSettings();
  const backend = parseBackendKey(backends?.selected);
  const connection = backend?.connection ?? settings?.agentConnection ?? info?.connection;
  const provider = connection ? providerOf(connection) : 'claude';
  const [pick, setPick] = useState<string | null>(null);
  const profiles = useModelPairs(provider, backend ? backend.agent : settings?.agentProfile ?? info?.agent, settings, connection === 'claude-api');
  const selected = profiles?.length ? (profiles.find(p => profileId(p) === pick)
    ?? chooseProfile(provider, profiles, settings?.defaults[provider])) : null;
  const blocked = agentBlocked(info);
  const callApi = useCallApi();
  const call = useCallState();
  const widest = maxPanelWidth(window.innerWidth);
  const wide = panelWidth !== null && panelWidth >= widest - 2;
  return (
    <div data-note-target={closing ? undefined : project ? `@project:${project.id}` : '@agent'} className={`chat-screen is-panel side-panel is-right is-agent${closing ? ' is-closing' : ''}`} style={project ? { '--zone-hue': zoneHue(project) } as CSSProperties : undefined} aria-label="Chat panel" role="complementary" inert={closing} aria-hidden={closing || undefined}>
      <PanelHeader
        title={project ? orchestratorTitle(project.name) : backends ? (backends.selected ? backends.selectedName ?? backends.label(backends.selected) : 'Choose a backend') : NEW_THREAD}
        mark={project ? <Creature provider="orchestrator" state="idle" size={24} /> : undefined}
        titleMenu={project ? undefined : {
          label: backends ? 'Choose canvas backend' : 'Threads',
          mark: backends?.selected && <ProviderDot provider={provider} />,
          content: backends ? <BackendPicker menu={backends} requests={requests} onRequest={onRequest} /> : <AgentThreads onRequest={onRequest} requests={requests} threads={threads ?? []} current={null} connection={agentMeta(info)} now={now ?? Date.now()} onPick={(id) => onPickThread?.(id)} />,
        }}
        onNew={project || backends ? undefined : {
          label: 'New thread', testId: 'agent-new',
          // This is a new thread already: the message field is where it starts.
          run: () => document.querySelector<HTMLTextAreaElement>('.chat-screen.is-agent .cp-field')?.focus(),
        }}
        expand={{ label: wide ? 'Narrow the panel' : 'Widen the panel', pressed: wide, collapse: wide, run: () => onPanelResize(wide ? null : widest, true) }}
        onMinimise={project ? undefined : onClose}
        onClose={!project && call.on ? () => { callApi?.hangUp(null); onClose(); } : onClose}
        closeLabel={!project && call.on ? 'End the call and close' : undefined}
      />
      <section className="desk" aria-label="Chat">
        <div className="agent-start" data-testid="agent-start">
          {!project && <div className="agent-start-globe" aria-hidden="true"><span className="agent-start-orb"><IdleGlobe kind="idle" followAgent /></span></div>}
          <p className="agent-lead">{project ? 'What would you like to work on? I can pick up an existing chat or start one for the task.' : AGENT_LEAD}</p>
          {!project && <ul className="agent-chips" aria-label="Examples">
            {AGENT_PROMPTS.map((p) => (
              <li key={p.label}>
                <button type="button" className="agent-chip" disabled={blocked !== null} onClick={() => setFill({ text: p.text })}>{p.label}</button>
              </li>
            ))}
          </ul>}
        </div>
        {blocked !== null && (
          <div className="cs-banner is-provider" role="alert" data-testid="agent-unavailable">
            <span>{blocked}</span>
            {onLogIn && <button type="button" className="t-btn outline" onClick={onLogIn}>Log in</button>}
          </div>
        )}
        <Composer
          draftId={project ? `project-start:${project.id}` : `agent-start:${backends?.selected ?? 'default'}`}
          suggestion={project ? 'What needs attention in this project?' : AGENT_PROMPTS[0]!.text}
          provider={provider}
          name={project ? 'the project orchestrator' : 'the canvas agent'}
          predictive={!project}
          profiles={profiles}
          models={[]}
          model={selected?.model ?? null}
          effort={selected?.effort}
          modes={[]}
          mode=""
          running={false}
          blocked={blocked}
          offHint={project ? 'Project chat unavailable' : "The canvas agent can't run right now"}
          fill={fill}
          autoFocus
          onSend={(text, images, noteId) => onStart(text, images, selected ? profileId(selected) : undefined, ...(noteId ? [noteId] as const : []))}
          onStop={nothing}
          onModel={async id => setPick(id)}
          onMode={nothing}
          mic={project ? undefined : <MicButton disabled={blocked !== null} />}
          placeholder={project ? undefined : AGENT_PLACEHOLDER}
        />
        {!project && <CallLayer onClose={onClose} />}
      </section>
      <PanelEdge width={panelWidth} onResize={onPanelResize} />
    </div>
  );
}
