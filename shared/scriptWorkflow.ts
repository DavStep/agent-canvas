// A project release script can supply progress without asking Canvas to run its steps again.
export interface ScriptWorkflow {
  id: string;
  chat: string;
  folder: string;
  assignmentId?: string;
  at: number;
  status: 'running' | 'done' | 'failed' | 'interrupted';
  steps: { title: string; state: 'working' | 'done' | 'failed' | 'interrupted' }[];
}
