// What widgets read of the app, and how a button reaches it (App.tsx and the gallery provide it).
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Layout, Snapshot } from '../../../shared/types.ts';
import type { UsagePeriod, UsageSummary } from '../../../shared/usage.ts';
import { useCallApi } from '../voice/useCall.tsx';

export interface WidgetData {
  workflowMap?(id: string): import('../workflows/boardMaps.ts').BoardMap | undefined;
  openWorkflowChat?(id: string): void;
  expandedOperations?: ReadonlySet<string>;
  toggleOperation?(id: string): void;
  snapshot: Snapshot | null;
  layout: Layout | null;
  now: number;
  /** Sends text to the canvas agent as the owner's message. */
  ask(text: string): void;
  /** Account → Local activity history for a period (null while it is read). Left out, the voice call's read is used. */
  usageFor?(period: UsagePeriod): UsageSummary | null;
}

const WidgetDataContext = createContext<WidgetData | null>(null);
export const useWidgetData = (): WidgetData | null => useContext(WidgetDataContext);

export function WidgetDataProvider({ value, children }: { value: WidgetData; children?: ReactNode }) {
  // Without its own usage read (the app), widgets use the call's, and redraw when it arrives.
  const call = useCallApi();
  const [usageTick, setUsageTick] = useState(0);
  useEffect(() => (value.usageFor || !call ? undefined : call.onUsage(() => setUsageTick((n) => n + 1))), [call, value.usageFor]);
  const data = useMemo<WidgetData>(() => (value.usageFor || !call ? value : { ...value, usageFor: (p) => call.usageFor(p) }),
    // usageTick: a new read arrived, so the same function now answers something else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [value, call, usageTick]);
  return <WidgetDataContext.Provider value={data}>{children}</WidgetDataContext.Provider>;
}
