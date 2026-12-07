import { describe, expect, it } from "vitest";
import {
  rescueSheetDragOffset,
  rescueSheetMaxHeight,
  shouldDismissRescueSheet,
} from "../src/ui/rescue/rescueSheetModel";

describe("rescueSheetMaxHeight", () => {
  it("lets the sheet take half of a normal phone window", () => {
    expect(rescueSheetMaxHeight({ windowHeight: 844, bottomOffset: 148 })).toBe(422);
  });

  it("never grows past half the window, however small the dock is", () => {
    expect(rescueSheetMaxHeight({ windowHeight: 932, bottomOffset: 0 })).toBe(466);
  });

  it("gives up height to keep some conversation visible above a tall dock", () => {
    // 600 - 320 leaves 280 above the dock; 96 of that stays for the conversation.
    expect(rescueSheetMaxHeight({ windowHeight: 600, bottomOffset: 320 })).toBe(184);
  });

  it("keeps a usable minimum on a short window", () => {
    expect(rescueSheetMaxHeight({ windowHeight: 390, bottomOffset: 140 })).toBe(168);
  });

  it("never reaches above the top of the window", () => {
    expect(rescueSheetMaxHeight({ windowHeight: 300, bottomOffset: 200 })).toBe(100);
    expect(rescueSheetMaxHeight({ windowHeight: 300, bottomOffset: 400 })).toBe(0);
  });

  it("treats a negative offset as no dock", () => {
    expect(rescueSheetMaxHeight({ windowHeight: 800, bottomOffset: -20 })).toBe(400);
  });
});

describe("shouldDismissRescueSheet", () => {
  it("settles back after a short, slow drag", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 40, velocityY: 120, sheetHeight: 400 }),
    ).toBe(false);
  });

  it("closes once dragged far enough, even slowly", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 96, velocityY: 0, sheetHeight: 400 }),
    ).toBe(true);
  });

  it("asks for less travel on a short sheet", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 60, velocityY: 0, sheetHeight: 200 }),
    ).toBe(true);
    expect(
      shouldDismissRescueSheet({ translationY: 59, velocityY: 0, sheetHeight: 200 }),
    ).toBe(false);
  });

  it("closes on a quick downward flick", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 24, velocityY: 1200, sheetHeight: 400 }),
    ).toBe(true);
  });

  it("ignores a fast twitch that barely moved the sheet", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 6, velocityY: 2000, sheetHeight: 400 }),
    ).toBe(false);
  });

  it("does not close when the finger was moving back up", () => {
    expect(
      shouldDismissRescueSheet({ translationY: 30, velocityY: -1500, sheetHeight: 400 }),
    ).toBe(false);
  });
});

describe("rescueSheetDragOffset", () => {
  it("follows the finger downward", () => {
    expect(rescueSheetDragOffset(37.5)).toBe(37.5);
  });

  it("ignores upward travel", () => {
    expect(rescueSheetDragOffset(-20)).toBe(0);
    expect(rescueSheetDragOffset(0)).toBe(0);
  });
});
