import { useLocation, useNavigate } from "react-router-dom";
import { Segmented } from "@/components/primitives";

/** Tabs inside one sidebar entry: sibling views that used to be separate
 *  entries. Each tab is still a real URL, so a link or a reload lands on it. */
export function SubNav({ tabs, label }: { tabs: readonly { to: string; label: string }[]; label: string }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const current = tabs.find((t) => pathname === t.to)?.to ?? tabs[0]!.to;
  return (
    <Segmented
      label={label}
      options={tabs.map((t) => ({ value: t.to, label: t.label }))}
      value={current}
      onChange={(to) => navigate(to)}
    />
  );
}
