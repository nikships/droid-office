import { Engine } from './rust-engine.js';
export type SwitchState = { on: boolean; by?: string; at?: number };
export class SavedSwitch {
  private readonly service: Engine;
  constructor(
    dataDir: string,
    file: string,
    fallback: boolean,
    private onState: (state: SwitchState) => void,
  ) {
    this.service = new Engine('dispatch', { dataDir, file, fallback });
  }
  get on(): boolean {
    return this.service.call('on');
  }
  state(): SwitchState {
    return this.service.call('get');
  }
  set(on: boolean, by: string) {
    this.onState(this.service.call('set', { on, by }));
  }
}
export class FreshMain extends SavedSwitch {
  constructor(dataDir: string, onState: (state: SwitchState) => void) {
    super(dataDir, 'fresh-main.json', true, onState);
  }
}
