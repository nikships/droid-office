/**
 * The office-hosted voice call (`/ws/voice`). The office holds the Gemini Live session and the relay to the
 * Orchestrator; the companion only streams its microphone up and plays Gemini's speech back, showing what the
 * office says. Binary frames carry audio: 16 kHz mono PCM16 up, 24 kHz mono PCM16 down, little-endian.
 */
export const VOICE_CALL_PATH = '/ws/voice';
export const VOICE_MIC_RATE = 16_000;
export const VOICE_SPEAKER_RATE = 24_000;
/** What the call is doing, for the dock's header. */
export type VoiceCallPhase = 'connecting' | 'listening' | 'hearing' | 'speaking' | 'working' | 'waiting' | 'reconnecting';
export type VoiceNoteTone = 'info' | 'sent' | 'warn';
/** What the Orchestrator and its team are on, for the dock's work strip. `timed` while a turn from this call runs, so the dock shows its clock. */
export type VoiceCallWork = { label: string; paused: boolean; timed: boolean; team: { name: string; floor: string; doing?: string }[]; more: number };
/** From the companion. Closing the socket hangs up too. */
export type VoiceCallUp = { t: 'type'; text: string } | { t: 'hangup' };
/** To the companion. */
export type VoiceCallDown =
  /** Gemini is listening. `resumed` after a reconnect that kept the conversation. */
  | { t: 'ready'; resumed: boolean }
  /** The dock's header and work strip. `reading` is a reply or question the dock already shows. `cost` is formatted, absent when the model's rates are unknown. */
  | { t: 'state'; phase: VoiceCallPhase; reading?: 'reply' | 'question'; cost?: string; work?: VoiceCallWork }
  /** The owner's words as Gemini heard them, streamed. */
  | { t: 'heard'; text: string }
  /** Gemini's words, streamed; none while it reads out a reply the dock shows. */
  | { t: 'said'; text: string }
  /** Gemini finished or was cut off: the next words start new lines. */
  | { t: 'turn' }
  /** The owner barged in: drop the speech still queued. */
  | { t: 'interrupted' }
  /** The Orchestrator started a working turn. */
  | { t: 'working' }
  | { t: 'note'; text: string; tone: VoiceNoteTone }
  /** An Orchestrator reply, or an update nobody on the call asked for. */
  | { t: 'reply'; text: string; update: boolean }
  /** The call is over. `text` says why, with its length and cost; `failed` when it didn't end by hanging up. */
  | { t: 'ended'; text: string; failed: boolean };
