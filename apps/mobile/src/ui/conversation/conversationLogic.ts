/**
 * Pure decisions behind the conversation area (top bar, message list, notices).
 * Kept free of React Native imports so they can be unit-tested in plain Node.
 */
import type { TtsSpeed } from "@speechcoach/protocol";
import type {
  ChatBubbleMessage,
  ConnectionNotice,
  ConversationPhase,
} from "../../session/createConversationController";

// ---------------------------------------------------------------------------
// Secret gesture (opens the developer panel)
// ---------------------------------------------------------------------------

export const SECRET_TAP_COUNT = 5;
export const SECRET_TAP_WINDOW_MS = 2_000;

/**
 * Detects `requiredTaps` taps that all fall inside a sliding `windowMs` window.
 * Returns a function to call on every tap; it answers true on the tap that completes
 * the sequence and then starts over, so a sixth quick tap does not fire again.
 */
export function createTapSequenceDetector(
  requiredTaps: number = SECRET_TAP_COUNT,
  windowMs: number = SECRET_TAP_WINDOW_MS,
): (nowMs: number) => boolean {
  let tapTimes: number[] = [];
  return (nowMs) => {
    tapTimes = tapTimes.filter((tapMs) => nowMs - tapMs <= windowMs);
    tapTimes.push(nowMs);
    if (tapTimes.length < requiredTaps) return false;
    tapTimes = [];
    return true;
  };
}

// ---------------------------------------------------------------------------
// Top bar material
// ---------------------------------------------------------------------------

/**
 * - `glass`: iOS 26 Liquid Glass.
 * - `blur`: frosted blur of whatever scrolls underneath.
 * - `overlay`: translucent canvas tint, where no blur of the content is available.
 * - `solid`: opaque surface, when the user asked the system to reduce transparency.
 */
export type BarMaterial = "glass" | "blur" | "overlay" | "solid";

export function pickBarMaterial(input: {
  platform: string;
  liquidGlassAvailable: boolean;
  reduceTransparency: boolean;
}): BarMaterial {
  if (input.reduceTransparency) return "solid";
  if (input.liquidGlassAvailable) return "glass";
  // On Android a blur needs a blur target wrapped around the content, which a
  // self-contained bar cannot provide; the translucent tint is the honest fallback.
  if (input.platform === "ios" || input.platform === "web") return "blur";
  return "overlay";
}

// ---------------------------------------------------------------------------
// Message list
// ---------------------------------------------------------------------------

/** "0.8x", "1.0x", "1.2x". */
export function formatSpeedLabel(speed: TtsSpeed): string {
  return `${speed.toFixed(1)}x`;
}

/** The replay and speed actions belong to the newest AI reply only. */
export function findLatestAssistantMessageId(
  messages: readonly ChatBubbleMessage[],
): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === "assistant") return message.id;
  }
  return null;
}

/**
 * The draft bubble shows what is being heard. It stays for the short moment after the
 * mic is released while the final wording is still on its way, so the words never vanish.
 */
export function shouldShowDraftBubble(
  phase: ConversationPhase,
  liveUserTranscript: string,
): boolean {
  if (phase === "recording") return true;
  return phase === "processing" && liveUserTranscript.trim().length > 0;
}

/**
 * The thinking bubble bridges the wait between the user's turn and the first words of
 * the reply. `lastMessageIdAtTurnStart` is the newest message when the user started
 * speaking: a finished reply still sitting at the end is then known to be the previous
 * turn's, not this one's.
 */
export function shouldShowThinkingBubble(input: {
  phase: ConversationPhase;
  lastMessage: ChatBubbleMessage | undefined;
  lastMessageIdAtTurnStart: string | null;
}): boolean {
  const { phase, lastMessage, lastMessageIdAtTurnStart } = input;
  if (phase !== "processing") return false;
  if (!lastMessage || lastMessage.role === "user") return true;
  if (lastMessage.id === lastMessageIdAtTurnStart) return true;
  // This turn's reply exists: keep the dots only until its first words arrive.
  return lastMessage.text.trim().length === 0;
}

/** How close to the end (in points) still counts as "reading the newest content". */
export const PINNED_TO_END_THRESHOLD = 96;
/** Ignores sub-point jitter when deciding the user scrolled back. */
const SCROLL_BACK_TOLERANCE = 4;

export interface ScrollPinState {
  /** True while the list should keep following new content. */
  pinnedToEnd: boolean;
  lastOffsetY: number;
  /** How tall the content and the list were when `lastOffsetY` was seen. */
  lastContentHeight: number;
  lastViewportHeight: number;
}

export const INITIAL_SCROLL_PIN_STATE: ScrollPinState = {
  pinnedToEnd: true,
  lastOffsetY: 0,
  lastContentHeight: 0,
  lastViewportHeight: 0,
};

/**
 * Follows new content unless the user scrolled back to re-read something. Only a move
 * toward older content releases the pin, so the list's own animated scroll to the end
 * (which passes through "far from the end" positions) never does.
 *
 * A backward move also says nothing about the user when the content or the list changed
 * size since the last position: a bubble that leaves pulls the position back by itself,
 * and padding added at the end in the same moment (the rescue sheet rising) makes that
 * position look far from the end. The pin is kept then, so the list still follows.
 */
export function nextScrollPinState(
  previous: ScrollPinState,
  metrics: { offsetY: number; contentHeight: number; viewportHeight: number },
): ScrollPinState {
  const distanceFromEnd =
    metrics.contentHeight - metrics.viewportHeight - metrics.offsetY;
  const sizeChanged =
    metrics.contentHeight !== previous.lastContentHeight ||
    metrics.viewportHeight !== previous.lastViewportHeight;
  let pinnedToEnd = previous.pinnedToEnd;
  if (distanceFromEnd <= PINNED_TO_END_THRESHOLD) {
    pinnedToEnd = true;
  } else if (
    !sizeChanged &&
    metrics.offsetY < previous.lastOffsetY - SCROLL_BACK_TOLERANCE
  ) {
    pinnedToEnd = false;
  }
  return {
    pinnedToEnd,
    lastOffsetY: metrics.offsetY,
    lastContentHeight: metrics.contentHeight,
    lastViewportHeight: metrics.viewportHeight,
  };
}

// ---------------------------------------------------------------------------
// Streaming text
// ---------------------------------------------------------------------------

export interface StreamingSegment {
  /** Full text shown so far. */
  text: string;
  /** Characters before this index are fully visible; the rest is fading in. */
  settledLength: number;
  /** When the current fade started. */
  startedAtMs: number;
  /** Increases with every new fade, to restart the animation. */
  index: number;
}

export function initialStreamingSegment(
  text: string,
  isStreaming: boolean,
  nowMs: number,
): StreamingSegment {
  return {
    text,
    settledLength: isStreaming ? 0 : text.length,
    startedAtMs: nowMs,
    index: 0,
  };
}

/**
 * Words that arrive while a fade is still running join that fade; a new fade starts
 * only once the previous one finished. This keeps fast streams from flickering
 * (no fade is ever cut short and restarted).
 */
export function advanceStreamingSegment(
  previous: StreamingSegment,
  nextText: string,
  nowMs: number,
  fadeMs: number,
): StreamingSegment {
  if (nextText === previous.text) return previous;

  const commonLength = commonPrefixLength(previous.text, nextText);
  const fadeFinished = nowMs - previous.startedAtMs >= fadeMs;

  if (commonLength < previous.text.length) {
    // Earlier words were rewritten: keep what still matches, fade in the rest.
    return {
      text: nextText,
      settledLength: Math.min(
        commonLength,
        fadeFinished ? commonLength : previous.settledLength,
      ),
      startedAtMs: nowMs,
      index: previous.index + 1,
    };
  }

  if (!fadeFinished) {
    return { ...previous, text: nextText };
  }
  return {
    text: nextText,
    settledLength: previous.text.length,
    startedAtMs: nowMs,
    index: previous.index + 1,
  };
}

function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a[index] === b[index]) index += 1;
  return index;
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------

export interface ActiveNotice {
  kind: "connection" | "banner";
  message: string;
  /** Offer a "重試" button. Only ever true for a connection notice. */
  canRetry: boolean;
}

/**
 * One notice at a time. Not being able to reach the practice partner matters more than
 * a nudge about session length, so the connection notice wins.
 */
export function pickNotice(
  connectionNotice: ConnectionNotice | null,
  bannerMessage: string | null,
): ActiveNotice | null {
  if (connectionNotice && connectionNotice.message.trim().length > 0) {
    return {
      kind: "connection",
      message: connectionNotice.message,
      canRetry: connectionNotice.canRetry,
    };
  }
  if (bannerMessage && bannerMessage.trim().length > 0) {
    return { kind: "banner", message: bannerMessage, canRetry: false };
  }
  return null;
}

/** The length the takeaway aims for; the timer keeps counting past it. */
export const SUMMARY_TARGET_SECONDS = 120;
/** How long a visit to the brainstorm side chat aims for; also only for pacing. */
export const BRAINSTORM_TARGET_SECONDS = 300;

/** Seconds as `mm:ss`. */
export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
}
