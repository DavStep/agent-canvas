import type { ProjectRunAction } from '../shared/projectRun.ts';

// Only the trusted click on the corresponding Run control can spend this single-use gesture.
// Preview guests have no canvas bridge. The agent and workflow APIs expose no Run action.
export function projectRunGesture() {
  let runClick: { root: string; action: string; id?: string; revision?: string; instance?: string; text?: string } | null = null;
  window.addEventListener('click', event => {
    const button = event.target instanceof Element && event.target.closest<HTMLElement>('button[data-run-action]');
    const root = button && button.closest<HTMLElement>('[data-run-root]')?.dataset.runRoot;
    runClick = null;
    if (!event.isTrusted || !root || !button) return;
    const action = button.dataset.runAction!;
    const text = action === 'save' ? button.closest('.run-editor')?.querySelector('textarea')?.value : undefined;
    runClick = { root, action, id: button.dataset.runId, revision: button.dataset.runRevision, instance: button.dataset.runInstance, text };
    const current = runClick;
    setTimeout(() => { if (runClick === current) runClick = null; }, 0);
  }, true);

  return (root: string, action: ProjectRunAction) => {
    const click = runClick;
    runClick = null;
    return !!click && click.root === root && click.action === action.kind && click.id === ('id' in action ? action.id : undefined)
      && (!('revision' in action) || click.revision === action.revision)
      && (!('instance' in action) || click.instance === action.instance)
      && (action.kind !== 'save' || click.text === action.text);
  };
}
