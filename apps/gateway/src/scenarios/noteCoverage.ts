/**
 * Which of the learner's notes have already come up, worked out from the words said so
 * far, so the podcast coach can move on to a fresh angle instead of circling.
 */

const STOP_WORDS = new Set(
  (
    "about after also because been before being between both could does each even every from " +
    "have having here into just like made make many more most much only other over same should " +
    "some somebody someone something such than that their them then there these they thing " +
    "things this those through very want what when where which while will with would your"
  ).split(" "),
);

function stemsOf(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]+/g) ?? [])
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word))
    .map((word) => word.replace(/(?:ing|ed|es|s|e)$/, ""))
    .filter((stem) => stem.length >= 3);
}

/** Words that say "a way of looking at it" without saying which. */
const ANGLE_WORDS = /\b(?:side|angle|view|part|question|perspective|point|lens)\b/gi;

/** Whether `text` brings up the angle called `label`, going by the label's own words. */
export function mentionsAngle(label: string, text: string): boolean {
  const stems = [...new Set(stemsOf(label.replace(ANGLE_WORDS, " ")))];
  if (stems.length === 0) return text.toLowerCase().includes(label.toLowerCase());
  const spoken = new Set(stemsOf(text));
  return stems.filter((stem) => spoken.has(stem)).length * 2 >= stems.length;
}

/**
 * Notes not yet touched, in their own order. A note counts as touched once half of its
 * content words were said. Notes without English words cannot be matched and are left out.
 */
export function untouchedNotes(notes: readonly string[], said: readonly string[]): string[] {
  const spoken = new Set(said.flatMap(stemsOf));
  return notes.filter((note) => {
    const stems = [...new Set(stemsOf(note))];
    if (stems.length === 0) return false;
    return stems.filter((stem) => spoken.has(stem)).length * 2 < stems.length;
  });
}
