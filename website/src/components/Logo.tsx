import type { CSSProperties } from 'react';
import { FACTORY_LOGO_PATH, FACTORY_LOGO_VIEWBOX } from '../svg/factory-logo';

export function Logo({ size = 16, className, style, label }: { size?: number; className?: string; style?: CSSProperties; label?: string }) {
  return (
    <svg aria-hidden={label ? undefined : true} className={className} fill="none" height={size} style={style} viewBox={FACTORY_LOGO_VIEWBOX} width={size} xmlns="http://www.w3.org/2000/svg">
      <title>{label ?? 'Droid Office'}</title>
      <path d={FACTORY_LOGO_PATH} fill="currentColor" />
    </svg>
  );
}
