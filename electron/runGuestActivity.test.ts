import { expect, it, vi } from 'vitest';
import { runGuestActivity } from './runGuestActivity.ts';

it('freezes a loaded hidden guest once, resumes on return or navigation, and cancels timers on disposal', () => {
  vi.useFakeTimers();
  try {
    let attached = false, loading = true;
    const sendCommand = vi.fn(async () => {});
    const guest = { isLoading: () => loading, isDestroyed: () => false, getURL: () => 'http://localhost:5186',
      debugger: { isAttached: () => attached, attach: () => { attached = true; }, sendCommand } };
    const activity = runGuestActivity(guest);
    activity.show(false);
    vi.advanceTimersByTime(800);
    expect(sendCommand).not.toHaveBeenCalled();
    loading = false;
    activity.settled();
    vi.advanceTimersByTime(800);
    expect(sendCommand).toHaveBeenLastCalledWith('Page.setWebLifecycleState', {state:'frozen'});
    activity.show(true);
    expect(sendCommand).toHaveBeenLastCalledWith('Page.setWebLifecycleState', {state:'active'});
    activity.show(false); activity.show(true);
    vi.advanceTimersByTime(800);
    expect(sendCommand).toHaveBeenCalledTimes(2);
    activity.show(false); activity.dispose();
    vi.runAllTimers();
    expect(sendCommand).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});
