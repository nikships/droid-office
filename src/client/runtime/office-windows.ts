import { forgeOf, forgeWords, normalizeRepo, repoWebUrl } from '../../shared/floors';
import type { Net } from '../net';
import type { store } from '../state';
import type { buildOffice } from '../world/office';
import type { Person } from '../world/character';
import type * as THREE from 'three';
import { FactoryTvTexture } from '../world/factory-tv';
import type { Hands } from '../world/hands';
import { toast } from '../ui/dom';
import { openPipelines, type PipelinesOpen } from '../ui/pipelines';
import type { SettingsPane } from '../ui/settings';
import { openElevator } from '../ui/elevator';
import { openCiWindow } from '../ui/factory-ci';
import { openComputers } from '../ui/factory-computers';
import { openBookshelf, type ShelfTab } from '../ui/bookshelf';
import type { mountWallBoards } from './wall-boards';

export interface OfficeWindowsHost {
  store: typeof store;
  net: Net;
  office: ReturnType<typeof buildOffice>;
  me: Person;
  hands: Hands;
  floorGithubRepo: ReturnType<typeof mountWallBoards>['floorGithubRepo'];
  showSettings(pane?: SettingsPane): void;
  ride(floor: string): void;
}

/** Window actions shared by the HUD, palette and in-world controls. */
export function createOfficeWindows(host: OfficeWindowsHost) {
  const { store, net, office, me, hands, floorGithubRepo, showSettings, ride } = host;
  /** The Computers window, on one computer when `id` is given. */
  const showComputers = (id?: string) => openComputers({ settings: () => showSettings('connections'), id });
  const showCi = (add = false) => openCiWindow({ floorRepo: floorGithubRepo(), add });

  function showElevator() {
    openElevator({ net, ride });
  }

  /** The Pipelines window: on one run, or on its Run workflow form. */
  function showPipelines(open: PipelinesOpen = {}) {
    openPipelines(net, open);
  }

  /** Where a file of the floor's project is on its forge, from the origin remote, or undefined without one. */
  function blobBase(): { url: string; site: string } | undefined {
    const repo = normalizeRepo(store.project?.remote);
    if (!repo) return undefined;
    const forge = forgeOf(repo);
    return { url: `${repoWebUrl(repo)}${forge === 'gitlab' ? '/-' : ''}/blob/HEAD`, site: forgeWords(forge).site };
  }

  function showBookshelf(tab?: ShelfTab) {
    if (!store.floor) return toast('Take the elevator to a floor first');
    openBookshelf({ floor: store.floor, project: store.project?.name, blob: blobBase(), onTurn: turnPage, tab, openFactorySettings: () => showSettings('connections') });
  }

  // The bookshelf's AutoWiki volumes: there once Factory has a wiki of this floor's repository, a
  // "writing" label while /wiki runs. Set only when that changes, not on every Factory broadcast.
  let shelfWiki = '';
  const paintShelfWiki = () => {
    const f = store.floor ? store.factory.wiki.floors[store.floor] : undefined;
    const job = f?.job?.state;
    const next = job === 'starting' || job === 'running' ? 'writing' : f?.latest ? 'wiki' : 'none';
    if (next === shelfWiki) return;
    shelfWiki = next;
    office.setShelfWiki(next);
  };
  store.on('factory', paintShelfWiki);
  store.on('floor', paintShelfWiki);

  /** You turned a page on the bookshelf: so does the book in your hands, for everyone watching it too. */
  function turnPage() {
    me.turnPage();
    hands.turnPage();
  }

  return { showComputers, showCi, showElevator, showPipelines, showBookshelf };
}

/** Mounts the lounge TV and refreshes worker credit hints when the displayed session totals change. */
export function mountFactoryTv(state: typeof store, office: ReturnType<typeof buildOffice>, creditsChanged: () => void) {
  const tvTex = new FactoryTvTexture();
  const renderTv = (force = false) => tvTex.render(state.factory, Date.now(), force);
  const tvMat = office.tvScreen.material as THREE.MeshBasicMaterial;
  tvMat.color.set('#ffffff');
  tvMat.map = tvTex.texture;
  tvMat.toneMapped = false;
  renderTv(true);
  // Running sessions' ages tick by the minute; the texture skips a redraw that would look the same.
  setInterval(() => renderTv(), 30_000);
  let workerCredits = '';
  state.on('factory', () => {
    renderTv();
    const k = JSON.stringify(state.factory.sessions.office);
    if (k === workerCredits) return;
    workerCredits = k;
    creditsChanged();
  });
  return renderTv;
}
