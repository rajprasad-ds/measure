import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";

type Props = {
  screenKey: string;
  children: ReactNode;
};

/**
 * Keeps tab changes visually calm without transforming the page shell.
 * Avoiding transforms here preserves viewport-fixed navigation and overlays.
 */
export default function TabScreenTransition({ screenKey, children }: Props) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={screenKey}
        className="measure-tab-transition"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: 0.2 } }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
