/**
 * 罗盘 3.1: every module has its own icon colour. The sidebar's icon tiles,
 * the tile beside a page's title and the 工具箱 cards all take it from here,
 * so a module looks the same wherever it shows up. The colours themselves
 * (a light and a dark stop per tone) are in compass.css.
 */
export type Tone = "blue" | "indigo" | "red" | "orange" | "amber" | "green" | "teal" | "cyan" | "purple" | "pink" | "slate" | "gray";

const TONES: [prefix: string, tone: Tone][] = [
  ["/dashboard", "blue"],
  ["/calendar", "red"],
  ["/leads", "orange"],
  ["/pool", "green"],
  ["/browser", "cyan"],
  ["/applications", "indigo"],
  ["/resumes", "teal"],
  ["/mock-interview", "purple"],
  ["/insights", "pink"],
  ["/tools", "slate"],
  ["/resume-drill", "orange"],
  ["/interviews", "indigo"],
  ["/question-banks", "blue"],
  ["/companies", "cyan"],
  ["/lists", "amber"],
  ["/compare", "green"],
  ["/library", "amber"],
  ["/contacts", "teal"],
  ["/journey", "pink"],
  ["/personality", "purple"],
  ["/settings", "gray"],
];

/** The tone of the module a path belongs to (the longest matching prefix); blue when none does. */
export function toneForPath(pathname: string): Tone {
  let best: [string, Tone] | null = null;
  for (const entry of TONES) {
    const prefix = entry[0];
    const within = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (within && (!best || prefix.length > best[0].length)) best = entry;
  }
  return best ? best[1] : "blue";
}
