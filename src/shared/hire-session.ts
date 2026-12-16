import type { AgentChoice } from './protocol.js';
export type HireSession = AgentChoice & {
  id: string;
  cwd: string;
  cwdExists?: boolean;
  onFloor?: boolean;
  title: string;
  summary?: string;
  startedAt?: number;
  updatedAt: number;
  messages?: number;
  outcome?: string;
  request: string;
  lastRequest?: string;
  reply: string;
};
