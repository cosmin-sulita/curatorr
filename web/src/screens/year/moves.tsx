// How the parts of a card in the year in review arrive. With reduced motion they only fade in, already in place.
import { animate, motion, useMotionValue, useReducedMotionConfig, useTransform } from 'motion/react';
import { useEffect } from 'react';
import { ENTERED, ENTRANCE_SPRING } from '../../lib/wizard';

/** Seconds until the first part comes, when the card before is all but gone, and between one part and the next. */
const START = 0.08;
const BEAT = 0.065;
/** Parts after this many come together, so a card is all there within about a second, however much it shows. */
const MOST_TURNS = 10;
const wait = (turn: number) => START + Math.min(turn, MOST_TURNS) * BEAT;

export function useMoves() {
  const still = useReducedMotionConfig();
  return {
    /** Words, coming up one line after the other: `turn` is how many go before. */
    rise: (turn: number) => ({
      initial: { opacity: 0, ...(!still && { transform: 'translateY(14px)' }) },
      animate: ENTERED,
      transition: { ...ENTRANCE_SPRING, delay: wait(turn) },
    }),
    /** A poster dealt onto the card, where it comes to rest leaning `lean` degrees. */
    deal: (turn: number, lean = 0) => {
      const rest = `translateY(0px) rotate(${lean}deg)`;
      return {
        initial: { opacity: 0, transform: still ? rest : `translateY(56px) rotate(${lean + 8}deg)` },
        animate: { opacity: 1, transform: rest },
        transition: { type: 'spring', stiffness: 260, damping: 24, delay: wait(turn) },
      } as const;
    },
    /** A bar of a chart, growing from its start along `axis`. */
    grow: (turn: number, axis: 'scaleX' | 'scaleY') => ({
      initial: !still && { [axis]: 0 },
      animate: { [axis]: 1 },
      transition: { ...ENTRANCE_SPRING, stiffness: 200, delay: wait(turn) },
    }),
  };
}

/** A number that counts up as its card arrives. Screen readers get it whole. */
export function CountUp({ to }: { to: number }) {
  const still = useReducedMotionConfig();
  const count = useMotionValue(still ? to : 0);
  const shown = useTransform(count, (n) => Math.round(n));
  useEffect(() => {
    if (still) return count.set(to);
    const run = animate(count, to, { duration: 0.9, ease: [0.16, 1, 0.3, 1] });
    return () => run.stop();
  }, [count, to, still]);
  return (
    <>
      <span className="sr-only">{to}</span>
      <motion.span aria-hidden>{shown}</motion.span>
    </>
  );
}
