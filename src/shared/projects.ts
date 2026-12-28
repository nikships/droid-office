import type { ProjectCanvas } from './project-canvas.js';

export interface ProjectMember {
  workerId: string;
  assignment: string;
  revision?: number;
  status?: 'working' | 'blocked' | 'failed' | 'partial' | 'done' | 'paused';
  evidence?: string;
  dependencies?: string[];
}

export interface Project {
  id: string;
  name: string;
  goal: string;
  floorId: string;
  leadId: string;
  members: ProjectMember[];
  status: 'active' | 'paused' | 'review' | 'accepted';
  archived: boolean;
  revision: number;
  goalRevision: number;
  deliveryEpoch?: number;
  createdAt: number;
  updatedAt: number;
  history: Array<{ at: number; kind: string; text: string; workerId?: string }>;
  canvas?: ProjectCanvas;
  canvases: { revision: number; html?: string; source?: string }[];
  data: Record<string, string>;
}
