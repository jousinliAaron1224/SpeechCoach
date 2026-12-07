/**
 * Formatting for the hidden developer panel. Pure functions, free of React Native
 * imports, so they can be unit-tested in plain Node.
 */
import type {
  ConnectionStatus,
  DevTurnTelemetry,
} from "../../session/createConversationController";

/** Time-to-first-audio target: a reply should start speaking within a second. */
export const TTFA_BUDGET_MS = 1_000;

const MISSING = "—";

/** "612 ms", or a dash when the value has not been measured. */
export function formatMs(value: number | null | undefined): string {
  return isMeasured(value) ? `${Math.round(value)} ms` : MISSING;
}

/** Bare number for table cells, where the unit lives in the column header. */
export function formatMsCell(value: number | null | undefined): string {
  return isMeasured(value) ? String(Math.round(value)) : MISSING;
}

export function formatProviderMode(mode: "live" | "mock" | null): string {
  if (mode === "live") return "Live";
  if (mode === "mock") return "Mock";
  return MISSING;
}

export function formatConnectionStatus(status: ConnectionStatus): string {
  return status;
}

export function isWithinTtfaBudget(value: number | null | undefined): boolean {
  return isMeasured(value) && value < TTFA_BUDGET_MS;
}

/** Keeps the tail of a long turn id, which is the part that differs between turns. */
export function shortTurnId(turnId: string, maxLength = 10): string {
  return turnId.length <= maxLength
    ? turnId
    : `…${turnId.slice(turnId.length - (maxLength - 1))}`;
}

export interface TurnTimingRow {
  turnId: string;
  label: string;
  /** End-to-end time to first audio, measured on the device. */
  ttfa: string;
  ttfaWithinBudget: boolean;
  /** Speech-to-text finalisation. */
  stt: string;
  /** LLM first token. */
  llmToken: string;
  /** LLM first complete sentence (what TTS starts from). */
  llmSentence: string;
  /** TTS first audio. */
  tts: string;
  /** Time to first audio as seen by the gateway. */
  gateway: string;
}

export const TURN_TIMING_COLUMNS = [
  { key: "ttfa", header: "TTFA" },
  { key: "stt", header: "STT" },
  { key: "llmToken", header: "LLM¹" },
  { key: "llmSentence", header: "LLMˢ" },
  { key: "tts", header: "TTS" },
  { key: "gateway", header: "GW" },
] as const satisfies readonly {
  key: keyof TurnTimingRow;
  header: string;
}[];

/** Newest turn first, so the turn just spoken is at the top of the table. */
export function buildTurnTimingRows(
  turns: readonly DevTurnTelemetry[],
): TurnTimingRow[] {
  return [...turns].reverse().map((turn) => {
    const metrics = turn.gatewayMetrics;
    return {
      turnId: turn.turnId,
      label: shortTurnId(turn.turnId),
      ttfa: formatMsCell(turn.ttfaMs),
      ttfaWithinBudget: isWithinTtfaBudget(turn.ttfaMs),
      stt: formatMsCell(metrics?.sttFinalizeMs),
      llmToken: formatMsCell(metrics?.llmFirstTokenMs),
      llmSentence: formatMsCell(metrics?.llmFirstSentenceMs),
      tts: formatMsCell(metrics?.ttsFirstAudioMs),
      gateway: formatMsCell(metrics?.gatewayTtfaMs),
    };
  });
}

function isMeasured(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
