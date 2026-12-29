import { z } from 'zod';
import { AGENT_EFFORTS } from '../../shared/protocol.js';
import { PROMPT_IMAGE_ID, PROMPT_IMAGES_MAX } from '../../shared/drops.js';
import { DROID_MODEL_MAX, isValidDroidModel } from '../agents.js';
export const floorRef = z.string().trim().min(1).max(4096).describe('Floor id, number, name or path.');
export const workerRef = z.string().trim().min(1).max(200).describe('Worker name or id.');
export const id = z.string().trim().min(1).max(1024);
export const text = z.string().max(20_000);
export const model = z.string().trim().min(1).max(DROID_MODEL_MAX).refine(isValidDroidModel, 'Model ids contain no whitespace or control characters.').describe('Exact model id from team_models.');
export const effort = z.enum(AGENT_EFFORTS).describe('Supported effort.');
export const images = z.array(z.string().regex(PROMPT_IMAGE_ID)).max(PROMPT_IMAGES_MAX).describe('Uploaded image ids.');
export const cloud = z
  .strictObject({
    computerId: id.optional().describe('Existing Factory computer id.'),
    environmentId: id.optional().describe('Factory environment id (may incur charges).'),
    cwd: z.string().min(1).max(4096).optional().describe('Remote working folder.'),
  })
  .refine((a) => Boolean(a.computerId) !== Boolean(a.environmentId), 'Choose exactly one computerId or environmentId.');
