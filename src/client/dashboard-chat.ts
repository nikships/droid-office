import { CHAT_ATTACHMENT_PATH, CHAT_FILE_BYTES, CHAT_MESSAGES_MAX, CHAT_TEXT_MAX, type ChatAttachment, type ChatMessage, type ChatOwnerProfile, type ChatPerson } from '../shared/floor-chat';
import type { ServerMsg } from '../shared/protocol';
import type { Net } from './net';
import { withToken } from './token';
import { h } from './ui/dom';
import { formatFilePreviewBytes } from './ui/file-preview';
import { icon } from './ui/icons';

function face(person: ChatPerson, picture?: string) {
  const initials = person.name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('');
  const color = Array.from(person.id).reduce((hash, ch) => hash + ch.charCodeAt(0), 0) % 4;
  return h('span.fc-face', { title: person.name, 'aria-hidden': 'true', 'data-color': person.id === 'owner' ? 'owner' : color }, picture ? h('img', { src: picture, alt: '' }) : initials);
}

export function dashboardChat(net: Net, workspace: HTMLElement, guest: boolean) {
  let room = '';
  let you: ChatPerson | undefined;
  let owner: ChatOwnerProfile | undefined;
  let open: boolean | undefined;
  let together = false;
  let available = true;
  let busy = false;
  let generation = 0;
  const title = h('strong');
  const count = h('span.fc-count');
  const faces = h('span.fc-faces');
  const online = h('span.fc-online');
  const empty = h('div.fc-empty', {}, icon('message', 22), h('b', {}, 'Start the floor conversation'), h('span', {}, 'Everyone on this floor can read and reply.'));
  const log = h('div.fc-log', { role: 'log', 'aria-label': 'Floor messages', 'aria-live': 'polite', tabindex: 0 });
  const typing = h('div.fc-typing', { role: 'status' });
  const identity = h('span.fc-identity');
  const error = h('div.fc-error', { role: 'alert' });
  const input = h('textarea', { rows: 2, maxlength: CHAT_TEXT_MAX, placeholder: 'Message the floor…', 'aria-label': 'Message the floor' });
  const pick = h('input', { type: 'file', hidden: true, 'aria-label': 'Floor chat attachment' });
  const attach = h('button.btn.sm.icon.ghost', { type: 'button', 'aria-label': 'Attach a file to floor chat', title: 'Attach a file (up to 8 MB)', onclick: () => pick.click() }, icon('paperclip', 15));
  const send = h('button.btn.sm.icon.accent', { type: 'submit', 'aria-label': 'Send to floor chat', title: 'Send to floor chat' }, icon('arrowUp', 15));
  const selected = h('button.fc-selected', {
    type: 'button',
    hidden: true,
    title: 'Remove attachment',
    onclick: () => {
      pick.value = '';
      controls();
    },
  });
  const form = h('form.fc-compose', {}, pick, selected, input, h('div.fc-tools', {}, attach, identity, send));
  const toggle = h(
    'button.btn.sm.ghost.dash-top-btn.fc-toggle',
    { type: 'button', hidden: true, 'aria-label': 'Floor chat', 'aria-controls': 'floor-chat', onclick: () => togglePanel() },
    icon('message', 14),
    h('span.fc-toggle-label', {}, 'Chat'),
    count,
  );
  const close = h(
    'button.btn.sm.icon.ghost',
    {
      type: 'button',
      'aria-label': 'Close floor chat',
      title: 'Close floor chat',
      onclick: () => {
        togglePanel();
        toggle.focus();
      },
    },
    icon('x', 14),
  );
  const panel = h(
    'aside.floor-chat',
    { id: 'floor-chat', 'aria-label': 'Floor chat', 'aria-hidden': 'true', inert: true },
    h('header.fc-header', {}, h('div.fc-heading', {}, icon('message', 16), title, close), h('div.fc-private', {}, icon('lock', 12), 'People only. Never sent to a worker or its terminal.')),
    h('div.fc-presence', {}, faces, online),
    log,
    typing,
    h('footer.fc-footer', {}, error, form),
  );
  workspace.append(h('div.fc-slot', {}, panel));

  function layout() {
    const wasOpen = workspace.classList.contains('with-chat');
    toggle.hidden = !available || !room;
    const isOpen = !toggle.hidden && (open ?? (guest || together));
    workspace.classList.toggle('with-chat', isOpen);
    panel.inert = !isOpen;
    panel.setAttribute('aria-hidden', String(!isOpen));
    toggle.setAttribute('aria-expanded', String(isOpen));
    if (!wasOpen && isOpen) log.scrollTop = log.scrollHeight;
  }
  function togglePanel() {
    open = !workspace.classList.contains('with-chat');
    layout();
    if (open) input.focus({ preventScroll: true });
    else net.send({ t: 'chat.typing', floor: room, typing: false });
  }
  function controls() {
    const file = pick.files?.[0];
    send.disabled = busy || (!input.value.trim() && !file);
    input.readOnly = attach.disabled = selected.disabled = busy;
    selected.hidden = !file;
    selected.textContent = file ? `${file.name}  ×` : '';
  }
  function reset() {
    room = '';
    you = undefined;
    owner = undefined;
    together = busy = false;
    generation++;
    input.value = pick.value = error.textContent = typing.textContent = '';
    log.replaceChildren();
    faces.replaceChildren();
    count.textContent = online.textContent = identity.textContent = '';
    controls();
    layout();
  }
  function append(message: ChatMessage) {
    const { from, at, attachment } = message;
    const isOwner = from.id === 'owner';
    const person = isOwner && owner ? { id: from.id, name: owner.name } : from;
    const time = new Date(at);
    const heading = h(
      'div.fc-byline',
      {},
      h('b', { title: person.name }, person.name),
      from.id === you?.id && h('small', {}, 'you'),
      isOwner && h('small', {}, 'owner'),
      h('time', { datetime: time.toISOString(), title: time.toLocaleString() }, time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
    );
    const body = h('div.fc-body', {}, heading, message.text && h('p', {}, message.text));
    if (attachment) {
      const url = withToken(`${CHAT_ATTACHMENT_PATH}?${new URLSearchParams({ floor: room, id: attachment.id })}`);
      const a = h(
        'a.fc-file',
        { href: url, download: attachment.name, referrerpolicy: 'no-referrer', title: `Download ${attachment.name}` },
        icon('file', 14),
        h('span', {}, attachment.name),
        h('small', {}, formatFilePreviewBytes(attachment.size)),
      );
      if (attachment.image) body.append(h('img.fc-image', { src: url, alt: attachment.name, loading: 'lazy', referrerpolicy: 'no-referrer' }));
      body.append(a);
    }
    empty.remove();
    log.append(h('article.fc-message', { 'data-owner': isOwner }, face(person, isOwner ? owner?.picture : undefined), body));
    if (log.childElementCount > CHAT_MESSAGES_MAX) log.firstElementChild?.remove();
  }
  pick.addEventListener('change', () => {
    error.textContent = '';
    if ((pick.files?.[0]?.size ?? 0) > CHAT_FILE_BYTES) {
      error.textContent = 'Attach a file of 8 MB or less.';
      pick.value = '';
    }
    controls();
  });
  input.addEventListener('input', () => {
    controls();
    net.send({ t: 'chat.typing', floor: room, typing: !!input.value.trim() });
  });
  input.addEventListener('blur', () => {
    if (room) net.send({ t: 'chat.typing', floor: room, typing: false });
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    if (!send.disabled) form.requestSubmit();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!room || send.disabled) return;
    const started = generation;
    busy = true;
    controls();
    error.textContent = '';
    try {
      const file = pick.files?.[0];
      let attachment: string | undefined;
      if (file) {
        const response = await fetch(withToken(`${CHAT_ATTACHMENT_PATH}?${new URLSearchParams({ floor: room, name: file.name })}`), { method: 'POST', body: file, signal: AbortSignal.timeout(30_000) });
        if (!response.ok) throw new Error(`Couldn't attach ${file.name} (${response.status}).`);
        attachment = ((await response.json()) as ChatAttachment).id;
      }
      if (generation !== started) return;
      const result = await net.request({ t: 'chat.send', floor: room, text: input.value, attachment });
      if (generation !== started) return;
      if (!result.ok) throw new Error(result.error ?? 'Message not sent.');
      input.value = pick.value = '';
      log.scrollTop = log.scrollHeight;
      input.focus();
    } catch (err) {
      if (generation === started) error.textContent = err instanceof Error ? err.message : 'Message not sent.';
    } finally {
      if (generation === started) {
        busy = false;
        controls();
      }
    }
  });
  return {
    toggle,
    reset,
    available(value: boolean) {
      available = value;
      layout();
    },
    receive(msg: ServerMsg, floorName: string) {
      if (msg.t === 'chat.snapshot') {
        reset();
        room = msg.floor;
        you = msg.you;
        title.textContent = title.title = `Floor chat · ${floorName}`;
        identity.textContent = `Chatting as ${you.name}`;
        for (const message of msg.messages) append(message);
        if (!msg.messages.length) log.append(empty);
        layout();
        log.scrollTop = log.scrollHeight;
      } else if (msg.t === 'chat.owner' && msg.floor === room) {
        owner = msg.profile;
        const person = { id: 'owner', name: owner.name };
        if (you?.id === 'owner') identity.textContent = `Chatting as ${owner.name}`;
        for (const article of log.querySelectorAll('.fc-message[data-owner]')) {
          article.firstElementChild?.replaceWith(face(person, owner.picture));
          const byline = article.querySelector('.fc-byline b');
          if (byline instanceof HTMLElement) byline.textContent = byline.title = owner.name;
        }
      } else if (msg.t === 'chat.message' && msg.floor === room) {
        const nearEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 40;
        append(msg.message);
        if (nearEnd) log.scrollTop = log.scrollHeight;
      } else if (msg.t === 'chat.presence' && msg.floor === room) {
        together = msg.members.length > 1;
        const names = msg.members.map((p) => p.name).join(', ');
        faces.replaceChildren(...msg.members.slice(0, 5).map((p) => face(p, p.id === 'owner' ? owner?.picture : undefined)));
        online.title = toggle.title = names;
        online.textContent = `${msg.members.length} online`;
        online.setAttribute('aria-label', `${online.textContent}: ${names}`);
        count.textContent = String(msg.members.length);
        const active = msg.members.filter((p) => p.typing && p.id !== you?.id).map((p) => p.name);
        typing.textContent = active.length ? `${active.join(', ')} ${active.length === 1 ? 'is' : 'are'} typing…` : '';
        layout();
      }
    },
  };
}
