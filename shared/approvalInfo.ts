// Optional descriptive metadata. Approval answers and saved permissions never depend on this data.
export interface ApprovalInfo {
  kind: 'command' | 'stdin' | 'edit' | 'read' | 'network' | 'mcp' | 'plan' | 'other';
  command?: string;
  /** Literal shell source inside the provider's command wrapper, for the explanatory text. */
  shell?: string;
  cwd?: string;
  reason?: string;
  trigger?: string;
  outsideSandbox?: boolean; // true when the provider explicitly identifies an unsandboxed operation
  host?: string;
  action?: string;
  name?: string;
  target?: string;
  arguments?: string;
  writes?: string[];
  grantRoot?: string;
  scripts?: Record<string, string>;
  prefix?: string[];
  savedRules?: string[];
  cancelOnDeny?: boolean;
  projectTask?: { from: string; to: string; task: string };
  providerOnce?: string;
  providerDeny?: string;
}
