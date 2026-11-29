import { AnimatePresence, motion } from "motion/react";
import type { ReactNode } from "react";
import { tabScreenVariants } from "./motion";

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
        variants={tabScreenVariants}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
