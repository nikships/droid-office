import { factoryModelAvailability } from '../../shared/factory-limits.js';
import { AGENT_EFFORTS, isAgentEffort, type AgentChoice, type SubagentModel, type WorkerInfo } from '../../shared/protocol.js';
import { availabilityWords, cannotRun, durationWords, type ModelAvailability } from '../../shared/subscriptions.js';
import type { DroidModelCatalogue, DroidModelOption } from '../droid-models.js';
import { matchModel } from '../model-match.js';
import { modelList, outsideModelList, outsideModelListMessage } from '../model-policy.js';
import { hireRefusal } from '../subscriptions/map.js';
import { factoryModelUsage, summarizeFactoryQuotas, summarizeProviderQuotas } from '../worker-status.js';
import { clip, no, ok, str } from './formatting.js';
import type { TeamModel, TeamReply, TeamRuntimeContext } from './types.js';

/**
 * The model a subagent runs when its lead leaves --model out: the Subagents setting, else the
 * office's default worker, else droid's own default (`droidDefault`, from its model list).
 */
export function defaultModel(ctx: TeamRuntimeContext, droidDefault?: string): string | undefined {
  return (ctx.opts.settings().agent ?? ctx.workers.officeDefault)?.model ?? droidDefault;
}

/** Droid's model list (cached briefly by the office), or nothing when droid can't say. */
export async function fetchCatalogue(ctx: TeamRuntimeContext): Promise<DroidModelCatalogue | undefined> {
  try {
    return await ctx.opts.models?.();
  } catch {
    return undefined;
  }
}

/** What subscriptions say about `model`: undefined when it can run, or nobody can tell. */
export function blockedModel(ctx: TeamRuntimeContext, model: string | undefined): ModelAvailability | undefined {
  if (!model) return undefined;
  const a = ctx.opts.availability?.(model);
  return cannotRun(a) ? a : undefined;
}

/** Why a worker on `model` can't run now, as team_models says it; undefined when it can. */
export function whyNotModel(ctx: TeamRuntimeContext, model: string, descriptor?: DroidModelOption): string | undefined {
  if (descriptor?.disabled) return descriptor.disabledReason ?? 'Switched off in Droid.';
  const a = blockedModel(ctx, model);
  if (a) return availabilityWords(a, ctx.now());
  const factory = ctx.opts.factory?.();
  const f = factory ? factoryModelAvailability(factory, descriptor ?? { id: model }, ctx.now()) : undefined;
  return f && f.state !== 'ok' ? f.reason : undefined;
}

/**
 * Why a subagent can't be hired on `model` (`undefined`: the default), naming the models the lead
 * may pick that can run; undefined when it can. `named`: the lead asked for it with --model.
 */
export async function refuseModel(ctx: TeamRuntimeContext, model: string | undefined, named: boolean, list: readonly SubagentModel[] | undefined, catalogue: DroidModelCatalogue | undefined): Promise<string | undefined> {
  try {
    await ctx.opts.recheckFactoryLimits?.();
  } catch {
    // An unreadable Factory state must not prevent hiring.
  }
  const id = model ?? defaultModel(ctx, catalogue?.defaultModel);
  if (!id) return undefined;
  const known = new Map([...(catalogue?.models ?? []), ...(catalogue?.disabledModels ?? [])].map((m) => [m.id, m]));
  const reason = whyNotModel(ctx, id, known.get(id));
  if (!reason) return undefined;
  const name = (x: string) => known.get(x)?.displayName?.replace(/^DroidProxy:\s*/i, '') ?? x;
  const pool = list ? list.map((m) => m.id) : (catalogue?.models ?? []).filter((m) => !m.legacy).map((m) => m.id);
  const fine = pool.filter((x) => x !== id && !whyNotModel(ctx, x, known.get(x)));
  const a = blockedModel(ctx, id);
  const head = a ? hireRefusal(name(id), a, ctx.now()) : `${name(id)} cannot run: ${reason}.`;
  const which = named ? '' : ' It is the default subagent model, so set model in team_hire.';
  if (!fine.length) return `${head}${which} No other model a subagent may run can run now either: tell whoever asked you.`;
  const shown = fine.slice(0, 8);
  return `${head}${which} Pick one that can: ${shown.join(', ')}${fine.length > shown.length ? `, and ${fine.length - shown.length} more in team_models` : ''}.`;
}

/**
 * Why `caller` can't spawn a worker on `model` (`undefined` when omitted) through office_worker_spawn:
 * outside the allowlist (resolved default included), or a model that can't run now. Undefined when it can.
 */
export async function refuseSpawnModel(ctx: TeamRuntimeContext, _caller: WorkerInfo, model?: string, cloud = false): Promise<string | undefined> {
  const list = modelList(ctx.opts.settings());
  const explicit = model?.trim() ? model.trim() : undefined;
  const named = explicit !== undefined;
  const officeModel = ctx.workers.officeDefault?.model;
  const catalogue = await fetchCatalogue(ctx);
  let resolved = explicit;
  if (resolved === undefined) {
    if (cloud) {
      resolved = officeModel && !officeModel.startsWith('custom:') ? officeModel : undefined;
    } else {
      resolved = officeModel ?? catalogue?.defaultModel;
    }
  }
  if (outsideModelList(list, resolved)) return outsideModelListMessage(resolved ? clip(resolved, 60) : undefined, list!, named);
  return resolved ? refuseModel(ctx, resolved, named, list, catalogue) : undefined;
}

/**
 * What a subagent runs: what its lead asked for, else the Subagents setting, else the office
 * default. When `list` is set, the resolved model (explicit or default) must be on `list`.
 */
export function resolveModelChoice(ctx: TeamRuntimeContext, b: Record<string, unknown>, droidDefault: string | undefined, list: readonly SubagentModel[] | undefined): Partial<AgentChoice> | string {
  const s = ctx.opts.settings();
  const model = typeof b.model === 'string' && b.model.trim() ? b.model.trim() : undefined;
  const effort = b.effort === undefined || b.effort === '' ? undefined : b.effort;
  if (effort !== undefined && !isAgentEffort(effort)) return `Effort is one of ${AGENT_EFFORTS.join(', ')}`;
  const resolved = model ?? defaultModel(ctx, droidDefault);
  if (outsideModelList(list, resolved)) return outsideModelListMessage(resolved ? clip(resolved, 60) : undefined, list!, model !== undefined);
  if (model === undefined && effort === undefined) return s.agent ? { ...s.agent } : {};
  // A worker hired with no model starts on the office default, effort and all, so what the lead
  // leaves out comes from the setting, else from that default.
  const base = s.agent ?? ctx.workers.officeDefault;
  const pickedModel = model ?? base?.model;
  const pickedEffort = effort ?? base?.effort;
  return { ...(pickedModel ? { model: pickedModel } : {}), ...(pickedEffort ? { effort: pickedEffort } : {}) };
}

/**
 * The models a lead may give a subagent, with what it needs to choose: credit multiplier,
 * provider, efforts and the owner's note. With no list in Settings, every current model droid has.
 */
export async function handleModels(ctx: TeamRuntimeContext, caller: WorkerInfo, includeDisabled = false): Promise<TeamReply> {
  const why = ctx.cannotHire(caller);
  if (why) return no(403, why);
  await Promise.allSettled([ctx.opts.recheckModels?.(), ctx.opts.recheckFactoryLimits?.()]);
  const now = ctx.now();
  const s = ctx.opts.settings();
  const catalogue = await fetchCatalogue(ctx);
  const known = new Map([...(catalogue?.models ?? []), ...(catalogue?.disabledModels ?? [])].map((m) => [m.id, m]));
  const preferred = defaultModel(ctx, catalogue?.defaultModel);
  const allowed = modelList(s);
  const fallback = preferred && !known.get(preferred)?.disabled && !outsideModelList(allowed, preferred) ? preferred : undefined;
  const factory = ctx.opts.factory?.();
  const describe = (id: string, m: DroidModelOption | undefined, note?: string): TeamModel => {
    const avail = ctx.opts.availability?.(id);
    const factoryAvailability = factory ? factoryModelAvailability(factory, m ?? { id }, now) : undefined;
    const blockedAvail = cannotRun(avail) ? avail : undefined;
    let stuck: string | undefined;
    if (m?.disabled) stuck = m.disabledReason ?? 'Switched off in Droid.';
    else if (blockedAvail) stuck = availabilityWords(blockedAvail, now);
    else if (factoryAvailability && factoryAvailability.state !== 'ok') stuck = factoryAvailability.reason;
    const usage = ctx.opts.usage?.(id, now);
    const factoryUsage = factoryModelUsage(factory, m ?? { id }, now);
    const benchmarks = ctx.opts.benchmarks?.(m?.displayName ?? id);
    const subscriptionProvider = usage?.provider ?? (avail && 'provider' in avail ? avail.provider : undefined);
    const emptyWin = usage?.windows.find((w) => w.leftPercent <= 0);
    const cooldownFor = (until: number | null, window: string): NonNullable<TeamModel['cooldown']> => ({
      until: until === null ? null : new Date(until).toISOString(),
      window,
      ...(until !== null && until > now ? { remainingMs: until - now, resetsIn: durationWords(until - now) } : {}),
    });
    let cooldown: TeamModel['cooldown'];
    if (factoryAvailability?.state === 'exhausted') {
      cooldown = cooldownFor(factoryAvailability.until, factoryAvailability.window);
    } else if (avail?.state === 'exhausted') {
      cooldown = cooldownFor(avail.until, avail.window || emptyWin?.name || 'quota');
    } else if (emptyWin) {
      cooldown = cooldownFor(emptyWin.resetsAt, emptyWin.name);
    }
    return {
      id,
      name: m?.displayName ?? id,
      ...(m?.provider ? { provider: m.provider } : {}),
      ...(m?.tokenMultiplier !== undefined && !m.custom ? { multiplier: m.tokenMultiplier } : {}),
      ...(m?.custom ? { custom: true as const } : {}),
      ...(m?.legacy ? { legacy: true as const } : {}),
      ...(m?.defaultReasoningEffort ? { defaultEffort: m.defaultReasoningEffort } : {}),
      ...(m?.supportedReasoningEfforts?.length ? { efforts: m.supportedReasoningEfforts } : {}),
      ...(m?.noImages ? { noImages: true as const } : {}),
      ...(m?.promo ? { promo: m.promo } : {}),
      ...(note ? { note } : {}),
      ...(id === fallback ? { default: true as const } : {}),
      ...(catalogue && !m ? { unlisted: true as const } : {}),
      ...(stuck ? { cannotRun: stuck } : {}),
      ...(subscriptionProvider ? { subscriptionProvider } : {}),
      ...(cooldown ? { cooldown } : {}),
      ...(usage ? { usage } : {}),
      ...(factoryUsage ? { factoryUsage } : {}),
      ...(benchmarks ? { benchmarks } : {}),
    };
  };
  const models = includeDisabled
    ? [...new Set([...known.keys(), ...(allowed ?? []).map((m) => m.id)])].map((id) => {
        const model = describe(id, known.get(id), allowed?.find((m) => m.id === id)?.note);
        return { ...model, enabled: !model.cannotRun && !outsideModelList(allowed, id) };
      })
    : allowed
      ? allowed.filter((a) => !known.get(a.id)?.disabled).map((a) => describe(a.id, known.get(a.id), a.note))
      : (catalogue?.models ?? []).filter((m) => !m.legacy).map((m) => describe(m.id, m));
  // With no allowlist, surface an unlisted configured default so the lead sees what omitting --model runs.
  if (fallback && !models.some((m) => m.id === fallback)) {
    const model = describe(fallback, known.get(fallback));
    models.unshift({ ...model, ...(includeDisabled ? { enabled: !model.cannotRun } : {}) });
  }
  const quotas = [...summarizeFactoryQuotas(factory, models, now), ...summarizeProviderQuotas(models, now)];
  return ok({
    restricted: !!allowed,
    models,
    ...(quotas.length ? { quotas } : {}),
    ...(fallback ? { defaultModel: fallback } : {}),
    ...(catalogue ? {} : { unavailable: true }),
  });
}

/**
 * Switches a subagent (or, for a building agent, any floor worker it follows) to the model `b.model`
 * names: an exact id or name, or the words the owner would type into Droid's /model filter.
 */
export async function handleSwitchModel(ctx: TeamRuntimeContext, lead: WorkerInfo, b: Record<string, unknown>): Promise<TeamReply> {
  const w = ctx.resolve(lead, b.worker);
  if (typeof w === 'string') return no(404, w);
  if (w.lead !== lead.id && !ctx.canControlWatched(lead)) return no(403, `${w.name} is an independent floor worker: only the owner or a building agent changes its model.`);
  if (w.kind !== 'agent') return no(400, `${w.name} is a shell and runs no model.`);
  if (w.cloud || w.remote) return no(409, `${w.name} runs outside this office, so its model can't be switched from here.`);
  if (!ctx.workers.switchModel) return no(409, 'Model switching is unavailable on this floor.');
  const query = str(b.model, 200).trim();
  if (!query) return no(400, 'Name the model: what you would type after /model in Droid (Sol, droidproxy sol), or an exact id from team_models.');
  const effort = b.effort === undefined || b.effort === '' ? undefined : b.effort;
  if (effort !== undefined && !isAgentEffort(effort)) return no(400, `Effort is one of ${AGENT_EFFORTS.join(', ')}`);
  const catalogue = await fetchCatalogue(ctx);
  if (!catalogue?.models.length) return no(503, 'Droid did not list its models just now. Try again in a moment.');
  const list = modelList(ctx.opts.settings());
  const pool = catalogue.models;
  const hit = matchModel(query, list ? pool.filter((m) => list.some((a) => a.id === m.id)) : pool);
  if ('error' in hit) {
    const outside = list ? matchModel(query, pool) : undefined;
    if (list && outside && !('error' in outside)) return no(403, outsideModelListMessage(clip(outside.model.id, 60), list));
    return no(404, hit.error);
  }
  const target = hit.model;
  const efforts = target.supportedReasoningEfforts;
  if (effort && efforts && !efforts.includes(effort)) {
    return no(400, efforts.length ? `${target.displayName} takes effort ${efforts.join('/')}.` : `${target.displayName} has no reasoning effort to pick: leave effort out.`);
  }
  const refused = await refuseModel(ctx, target.id, true, list, catalogue);
  if (refused) return no(409, refused);
  const result = await ctx.workers.switchModel(w.id, { id: target.id, name: target.displayName }, effort);
  if ('error' in result) return no(409, `${w.name}: ${result.error}`);
  return ok({
    worker: ctx.member(ctx.workers.get(w.id) ?? w, lead.id),
    model: { id: target.id, name: target.displayName },
    ...(effort ? { effort } : {}),
    applied: result.applied,
    ...(hit.others.length ? { otherMatches: hit.others.slice(0, 5).map((m) => ({ id: m.id, name: m.displayName })) } : {}),
  });
}
