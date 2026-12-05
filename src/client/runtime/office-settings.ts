import type { Net } from '../net';
import { type store, saveSettings, type Profile } from '../state';
import { describeSky } from '../world/sky';
import type { OfficeSound } from '../sound';
import type { DesktopNotifier } from '../notify';
import { openCharacter } from '../ui/character';
import { openSettings, type SettingsPane } from '../ui/settings';
import { OPEN_SETTINGS_EVENT } from '../ui/model-picker';
import { resolveSettingsPane } from '../../shared/settings-nav';
import type { Settings } from '../state';

export interface OfficeSettingsHost {
  net: Net;
  store: typeof store;
  settings: Settings;
  sound: OfficeSound;
  notifier: DesktopNotifier;
  readonly rendererSettings: NonNullable<NonNullable<Parameters<typeof openSettings>[1]['office']>['renderer']>;
  hireForWorktreeSetup(): void;
  showMyProfile(profile: Profile): void;
  applyGraphics(): void;
  invalidateHint(): void;
}

/** Binds the settings and character windows to the live office. */
export function createOfficeSettings(host: OfficeSettingsHost) {
  const { net, store, settings, sound, notifier, hireForWorktreeSetup, showMyProfile, applyGraphics, invalidateHint } = host;
  // A model picker's "Use your Claude or ChatGPT plan": Settings on that pane, or the open Settings turned to it.
  window.addEventListener(OPEN_SETTINGS_EVENT, (e) => {
    const want = (e as CustomEvent<{ pane?: string }>).detail?.pane;
    const pane = resolveSettingsPane(want);
    const tab = pane && document.getElementById(`settings-tab-${pane}`);
    if (tab) tab.click();
    else showSettings(pane);
  });
  function showSettings(pane?: SettingsPane) {
    openSettings(net, {
      surface: 'office',
      first: pane,
      hireForSetup: hireForWorktreeSetup,
      office: {
        settings,
        onChange: (s) => {
          Object.assign(settings, s);
          saveSettings(settings);
          sound.setVolume(settings.volume, settings.muted);
          sound.setAlertsMuted(settings.alertsMuted);
          sound.setMusicVolume(settings.music, settings.musicMuted);
          applyGraphics();
          // The hint names what's in your hand; the hands swap props by themselves next frame.
          invalidateHint();
        },
        onCharacter: editProfile,
        previewSound: () => sound.floorChime(),
        previewAlerts: () => sound.previewAlerts(),
        notifier,
        outside: store.sky ? { now: describeSky(store.sky), live: !!store.sky.city } : undefined,
        renderer: host.rendererSettings,
      },
    });
  }

  function editProfile() {
    openCharacter(false, (p) => {
      showMyProfile(p);
      net.send({ t: 'profile', name: p.name, color: p.color, look: p.look });
    });
  }

  return showSettings;
}
