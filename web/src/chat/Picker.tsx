import type { ReactNode } from 'react';
import { Dropdown, type DropdownOption } from '../components/Dropdown.tsx';

/** Compact Settings and composer variant of the shared value picker. */
export function Picker({ push, ...props }: {
  label: string; value: string; options: DropdownOption[]; onChange(v: string): void; disabled: boolean;
  display?: string; menuHint?: string; push?: boolean; icon?: ReactNode; title?: string; note?: string; description?: string;
}) {
  return <Dropdown {...props} className={`picker${push ? ' push' : ''}${props.disabled ? ' is-disabled' : ''}`}
    description={props.description ?? (props.note ? `${props.note}. ${props.title ?? ''}`.trim() : undefined)} />;
}
