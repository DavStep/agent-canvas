import type { ReactNode } from 'react';
import { Dropdown, type DropdownOption } from '../components/Dropdown.tsx';

/** Compact Settings and composer variant of the shared value picker. */
export function Picker({ push, category, ...props }: {
  label: string; value: string; options: DropdownOption[]; onChange(v: string): void; disabled: boolean;
  category?: string; display?: string; menuHint?: string; push?: boolean; icon?: ReactNode; title?: string; note?: string;
}) {
  return <Dropdown {...props} icon={category ? <span className="picker-category">{category}</span> : props.icon} className={`picker${push ? ' push' : ''}${props.disabled ? ' is-disabled' : ''}`}
    description={props.note ? `${props.note}. ${props.title ?? ''}`.trim() : undefined} />;
}
