import { Engine } from '../rust-engine.js';

// All projections passed to this service are snapshots. PTY handles and timers
// stay with the host and are checked again after an await.
export const policy = new Engine('workers', { kind: 'turns' });
