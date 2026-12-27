import { h } from '../dom';
import { icon } from '../icons';
export const chevron = () => h('span.wt-chevron', { 'aria-hidden': true }, icon('chevron', 14));
