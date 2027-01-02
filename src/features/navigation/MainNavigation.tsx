import { createPortal } from "react-dom";
import { LayoutGroup, motion } from "motion/react";

export type NavigationTab = "practice" | "revision" | "cards" | "history" | "streak" | "sync";

type Props = {
  activeTab: NavigationTab | "pending-feedback";
  onNavigate: (tab: NavigationTab) => void;
};

const TABS: Array<{ id: NavigationTab; label: string }> = [
  { id: "practice", label: "Home" },
  { id: "revision", label: "Revision" },
  { id: "streak", label: "Streak" },
  { id: "history", label: "History" },
];

function TabIcon({ tab }: { tab: NavigationTab }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (tab === "practice") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z" /></svg>;
  if (tab === "revision") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M5 5h14v14H5z" /><path d="M8 9h8M8 12h5M8 15h3" /><path d="m15 15 1.5 1.5L19 14" /></svg>;
  if (tab === "cards") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><rect x="4" y="4" width="13" height="16" rx="2" /><path d="M8 8h5M8 12h5M18 7h2v13a1 1 0 0 1-1 1H8" /></svg>;
  if (tab === "history") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>;
  if (tab === "streak") return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M12 21c4.2 0 7-2.8 7-6.4 0-2.9-1.6-4.8-4.1-7.1.1 2.4-1.1 3.3-2.4 3.8.2-3.7-1.8-6.6-4.6-8.3.4 3.4-2.9 5.7-2.9 10.1C5 17.4 7.8 21 12 21Z" /><path d="M12 17.9c1.6 0 2.7-1.1 2.7-2.5 0-.9-.5-1.7-1.4-2.5-.2 1.1-.7 1.5-1.5 1.8-.1-1.2-.8-2-1.8-2.6.1 1.3-.8 2-.8 3.3 0 1.4 1.1 2.5 2.8 2.5Z" /></svg>;
  return <svg viewBox="0 0 24 24" aria-hidden="true" {...common}><path d="M4 7h16M4 12h16M4 17h16" /><circle cx="7" cy="7" r="1" fill="currentColor" /><circle cx="17" cy="12" r="1" fill="currentColor" /><circle cx="9" cy="17" r="1" fill="currentColor" /></svg>;
}

export default function MainNavigation({ activeTab, onNavigate }: Props) {
  return createPortal(
    <nav className="bottom-navigation" aria-label="Main navigation">
      <LayoutGroup id="main-navigation">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={activeTab === id ? "page" : undefined}
            onClick={() => onNavigate(id)}
          >
            {activeTab === id && (
              <motion.span
                className="bottom-navigation-capsule"
                layoutId="main-navigation-capsule"
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
                aria-hidden="true"
              />
            )}
            <span className="bottom-navigation-content">
              <TabIcon tab={id} />
              <span>{label}</span>
            </span>
          </button>
        ))}
      </LayoutGroup>
    </nav>,
    document.body,
  );
}
