import { createContext, useContext, useState, type ReactNode } from 'react';
import { usePathname } from 'expo-router';
import type { SandboxPreview } from '@gambo/core/sandbox';
import { useSlip } from '../../state/slip';
import { useSlipPreview } from '../create/useSlipPreview';
type UI = { expanded: boolean; setExpanded(value: boolean): void; preview: SandboxPreview | null; error: string };
const Context = createContext<UI>({ expanded: false, setExpanded() {}, preview: null, error: '' });
export const useSlipUI = () => useContext(Context);
export function SlipUiProvider({ children }: { children: ReactNode }) {
  const path = usePathname(), [disclosure, setDisclosure] = useState({ path, expanded: false });
  const slip = useSlip(), result = useSlipPreview(slip.editor);
  const expanded = disclosure.path === path && disclosure.expanded;
  const setExpanded = (value: boolean) => setDisclosure({ path, expanded: value });
  return <Context.Provider value={{ expanded, setExpanded, ...result }}>{children}</Context.Provider>;
}
