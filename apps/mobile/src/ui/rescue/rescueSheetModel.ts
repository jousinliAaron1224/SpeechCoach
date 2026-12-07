/**
 * Pure sizing and gesture rules for the Chinese rescue sheet.
 * Kept free of React Native imports so the rules can be unit tested, and written as
 * worklets where the drag gesture needs them on the UI thread.
 */

/** The sheet is a half-height drawer: the AI's last line must stay visible above it. */
const MAX_WINDOW_SHARE = 0.5;
/** Conversation that must stay visible above the sheet even on very short windows. */
const MIN_CONTEXT_PEEK = 96;
/** Below this the sheet could not show one whole suggestion. */
const MIN_SHEET_HEIGHT = 168;

/** A slow drag dismisses once the sheet has travelled this share of its own height... */
const DISMISS_DISTANCE_SHARE = 0.3;
/** ...but never requires more than this many points, so tall sheets stay easy to close. */
const DISMISS_DISTANCE_CAP = 96;
/** A quick downward flick (points per second) dismisses after only a short travel. */
const DISMISS_FLICK_VELOCITY = 900;
const DISMISS_FLICK_MIN_TRAVEL = 16;

export interface RescueSheetBounds {
  /** Height of the window the sheet is shown in. */
  windowHeight: number;
  /** Distance from the window bottom to the sheet's bottom edge (the voice dock height). */
  bottomOffset: number;
}

/**
 * Tallest the sheet may grow before its suggestions scroll inside it: about half the
 * window, less when the voice dock leaves little room, and never over the top edge.
 */
export function rescueSheetMaxHeight({
  windowHeight,
  bottomOffset,
}: RescueSheetBounds): number {
  const roomAboveDock = Math.max(0, windowHeight - Math.max(0, bottomOffset));
  const preferred = Math.min(
    windowHeight * MAX_WINDOW_SHARE,
    roomAboveDock - MIN_CONTEXT_PEEK,
  );
  return Math.round(Math.min(roomAboveDock, Math.max(MIN_SHEET_HEIGHT, preferred)));
}

export interface RescueSheetRelease {
  /** How far down the finger has dragged the sheet, in points. */
  translationY: number;
  /** Downward finger speed at release, in points per second. */
  velocityY: number;
  /** Current height of the sheet. */
  sheetHeight: number;
}

/**
 * Decides whether letting go of a dragged sheet closes it or lets it settle back.
 * Runs on the UI thread when the drag ends.
 */
export function shouldDismissRescueSheet({
  translationY,
  velocityY,
  sheetHeight,
}: RescueSheetRelease): boolean {
  "worklet";
  const distanceNeeded = Math.min(
    DISMISS_DISTANCE_CAP,
    sheetHeight * DISMISS_DISTANCE_SHARE,
  );
  if (translationY >= distanceNeeded) return true;
  return (
    velocityY >= DISMISS_FLICK_VELOCITY && translationY >= DISMISS_FLICK_MIN_TRAVEL
  );
}

/**
 * The sheet only follows the finger downward; pulling up would lift it off the dock
 * and uncover a gap, so upward travel is ignored.
 */
export function rescueSheetDragOffset(translationY: number): number {
  "worklet";
  return translationY > 0 ? translationY : 0;
}
