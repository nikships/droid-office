import type React from 'react';
import * as m from 'motion/react-m';

type RevealProps = {
  children: React.ReactNode;
  className?: string;
  delay?: number;
};

export function Reveal({ children, className, delay = 0 }: RevealProps) {
  return (
    <m.div className={className} initial={{ opacity: 0, y: 6 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={{ duration: 0.3, ease: [0.4, 0, 0.2, 1], delay }}>
      {children}
    </m.div>
  );
}
