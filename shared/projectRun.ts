export const RUN_FILE = '.agent-canvas/run.json';

export const runDevices = ['phone', 'tablet', 'desktop', 'fit'] as const;
export type RunDevice = typeof runDevices[number];
interface Named { id: string; name: string; device?: RunDevice }
export type RunTarget = Named & (
  | { type: 'url'; url: string }
  | { type: 'web'; command: string; cwd?: string; url?: string }
  | { type: 'terminal'; command: string; cwd?: string }
);

export interface RunSetup {
  text: string | null;
  targets: RunTarget[];
  defaultId?: string;
  revision: string;
  error?: string;
}
export interface PortListener {
  port: number; sameProject: boolean; pid?: number; name?: string; cwd?: string;
}
export interface ProjectResult {
  target: RunTarget;
  instance: string;
  status: 'open' | 'running' | 'stopped' | 'finished' | 'failed' | 'conflict';
  listener?: PortListener;
  canChangePort?: boolean;
  url?: string;
  exit?: string;
}
export interface ProjectRunState {
  setup: RunSetup;
  results: ProjectResult[];
  selected: string | null;
  output: string;
}
export type ProjectRunAction =
  | { kind: 'start' | 'restart'; id: string; revision: string }
  | { kind: 'openAnyway' | 'anotherPort'; id: string; revision: string; instance: string }
  | { kind: 'stop' | 'focus'; id: string }
  | { kind: 'save'; text: string; previous: string | null };

export const targetDetail = (target: RunTarget) => target.type === 'url' ? `Open ${target.url}`
  : [target.command, target.cwd && `in ${target.cwd}`, target.type === 'web' && target.url].filter(Boolean).join(' · ');
