import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * App Store review prompt, only at a moment of achievement.
 *
 * Each win adds points; once POINTS_TO_ASK is reached the native prompt shows after a
 * short delay, so it doesn't cover the result the user just saw. After asking, points
 * reset and we wait COOLDOWN_DAYS: Apple already caps it at 3 a year, and a new app
 * can't afford to annoy its first users.
 */
const KEY = 'review-prompt-v1';
const POINTS_TO_ASK = 2;
const COOLDOWN_DAYS = 120;
const DAY = 86_400_000;

type ReviewState = { points: number; days: string[]; lastAsked: number };

const EMPTY: ReviewState = { points: 0, days: [], lastAsked: 0 };

async function load(): Promise<ReviewState> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<ReviewState>) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

const save = (s: ReviewState) => AsyncStorage.setItem(KEY, JSON.stringify(s)).catch(() => {});

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

type WinOptions = {
  /** Points for this win. Default 1. */
  points?: number;
  /** Counts at most once a day under this tag. */
  oncePerDay?: string;
  /** Delay before showing the prompt, in ms. Default 1200. */
  delayMs?: number;
  /** false only adds the points (e.g. another celebration screen opens next). Default true. */
  ask?: boolean;
};

// Serializes calls so two wins in a row don't read the same state.
let chain: Promise<void> = Promise.resolve();

/** Records a win and, when it's time, shows the native review prompt. */
export function recordWin(opts: WinOptions = {}) {
  chain = chain.then(() => run(opts)).catch(() => {});
  return chain;
}

/** Asks with the points already earned, adding none. */
export const askIfEarned = (delayMs?: number) => recordWin({ points: 0, delayMs });

async function run({ points = 1, oncePerDay, delayMs = 1200, ask = true }: WinOptions) {
  const s = await load();

  if (oncePerDay) {
    const tag = `${oncePerDay}:${today()}`;
    if (s.days.includes(tag)) return;
    s.days = [tag, ...s.days].slice(0, 14);
  }
  s.points += points;

  const cooled = Date.now() - s.lastAsked >= COOLDOWN_DAYS * DAY;
  if (!ask || s.points < POINTS_TO_ASK || !cooled) {
    await save(s);
    return;
  }

  // Lazy import: an older build without the native module keeps working, it just doesn't ask.
  const StoreReview = await import('expo-store-review').catch(() => null);
  const ready =
    !!StoreReview &&
    (await StoreReview.isAvailableAsync().catch(() => false)) &&
    (await StoreReview.hasAction().catch(() => false));
  if (!ready) {
    await save(s);
    return;
  }

  s.points = 0;
  s.lastAsked = Date.now();
  await save(s);
  setTimeout(() => {
    StoreReview?.requestReview().catch(() => {});
  }, delayMs);
}
