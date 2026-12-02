// JSDOM has no top layer. Dispatch the toggle that a browser sends when the invoker opens it.
import { act } from 'react';

export function dropdownOptions(trigger: Element) {
  const panel = document.getElementById(trigger.getAttribute('popovertarget')!)!;
  act(() => panel.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })));
  return [...panel.querySelectorAll<HTMLButtonElement>('[role="option"]')];
}

export async function chooseOption(trigger: Element, value: string) {
  const option = dropdownOptions(trigger).find(row => row.value === value);
  if (!option) throw new Error('Missing option ' + value);
  await act(async () => option.click());
}
