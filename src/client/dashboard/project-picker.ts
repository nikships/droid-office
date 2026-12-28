import { claimEscape, h } from '../ui/dom';

type Choice = { id: string; name: string };
let serial = 0;

export function projectPicker(label: string, change: () => void) {
  const id = `pj-picker-${++serial}`;
  const name = h('span.mp-name', { id: `${id}-value` });
  const trigger = h('button.mp-trigger', { type: 'button', role: 'combobox', 'aria-label': label, 'aria-describedby': name.id, 'aria-controls': id, 'aria-expanded': 'false' }, h('span.mp-value', {}, name));
  const list = h('div.mp-list', { id, role: 'listbox', 'aria-label': label });
  const pop = h('div.mp-pop.pj-picker-pop', { popover: 'auto' }, list);
  const element = h('div.pj-picker', {}, trigger, pop);
  trigger.popoverTargetElement = pop;
  let choices: Choice[] = [];
  let cursor = 0;
  let release: (() => void) | undefined;
  function set(options: Choice[], value?: string) {
    choices = options;
    const selected = choices.find((item) => item.id === value) ?? choices[0];
    trigger.disabled = !selected;
    trigger.value = selected?.id ?? '';
    name.textContent = trigger.title = selected?.name ?? '';
    if (pop.matches(':popover-open')) pop.hidePopover();
  }
  function highlight(index: number) {
    list.children[cursor]?.classList.remove('cursor');
    cursor = (index + choices.length) % choices.length;
    const row = list.children[cursor];
    row.classList.add('cursor');
    trigger.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }
  function pick(index: number) {
    const next = choices[index].id;
    pop.hidePopover();
    trigger.focus({ preventScroll: true });
    if (next === trigger.value) return;
    set(choices, next);
    change();
  }
  function place() {
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 220), innerWidth - 24);
    const up = innerHeight - rect.bottom < Math.min(300, choices.length * 40 + 24) && rect.top > innerHeight - rect.bottom;
    pop.classList.toggle('up', up);
    pop.style.setProperty('--mp-left', `${Math.max(12, Math.min(rect.left, innerWidth - width - 12))}px`);
    pop.style.setProperty('--mp-width', `${width}px`);
    pop.style.setProperty('--mp-top', up ? 'auto' : `${rect.bottom + 4}px`);
    pop.style.setProperty('--mp-bottom', up ? `${innerHeight - rect.top + 4}px` : 'auto');
    pop.style.setProperty('--mp-max', `${Math.min(300, (up ? rect.top : innerHeight - rect.bottom) - 16)}px`);
  }
  pop.onmousedown = (event) => event.preventDefault();
  pop.onbeforetoggle = (event) => {
    const opening = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(opening));
    if (!opening) {
      release?.();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      trigger.removeAttribute('aria-activedescendant');
      return;
    }
    trigger.focus({ preventScroll: true });
    release = claimEscape(trigger, () => {
      pop.hidePopover();
      return true;
    });
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    list.replaceChildren(
      ...choices.map((item, i) => {
        const selected = item.id === trigger.value;
        return h(
          'div.mp-row',
          { id: `${id}-${i}`, role: 'option', class: selected ? 'on' : '', 'aria-selected': String(selected), title: item.name, onmouseenter: () => highlight(i), onclick: () => pick(i) },
          h('span.mp-check', { 'aria-hidden': 'true' }, selected ? '✓' : ''),
          h('span.mp-name', {}, item.name),
        );
      }),
    );
    highlight(choices.findIndex((item) => item.id === trigger.value));
  };
  pop.ontoggle = () => {
    if (pop.matches(':popover-open')) highlight(cursor);
  };
  trigger.onblur = () => pop.hidePopover();
  trigger.onkeydown = (event) => {
    if (event.isComposing) return;
    const open = pop.matches(':popover-open');
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!open) pop.showPopover();
      else highlight(cursor + (key === 'ArrowDown' ? 1 : -1));
    } else if (!open) return;
    else if (key === 'Home' || key === 'End') highlight(key === 'Home' ? 0 : choices.length - 1);
    else if (key === 'Enter' || key === ' ') pick(cursor);
    else if (key === 'Escape') pop.hidePopover();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    element,
    set,
    get value() {
      return trigger.value;
    },
    get name() {
      return trigger.title;
    },
  };
}
