import type { ReactNode } from 'react';
import { CardIcon } from '../components/CardIcon.tsx';
import { Dropdown, type DropdownOption } from '../components/Dropdown.tsx';

/** Compact Settings and composer variant of the shared value picker. */
export function Picker({ push, nextTurn, ...props }: {
  label: string; value: string; options: DropdownOption[]; onChange(v: string): void; disabled: boolean;
  display?: string; menuHint?: string; push?: boolean; icon?: ReactNode; title?: string; nextTurn?: string;
}) {
  return <Dropdown {...props} className={`picker${push ? ' push' : ''}${props.disabled ? ' is-disabled' : ''}${nextTurn ? ' is-next-turn' : ''}`}
    trailingIcon={nextTurn && <CardIcon name="clock" />}
    title={nextTurn ?? props.title} description={nextTurn} menuHint={nextTurn ?? props.menuHint} />;
}
