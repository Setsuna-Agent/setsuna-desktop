// Adapted from beUI (MIT): https://beui.dev/components/motion/aspect-ratio
import { type HTMLMotionProps, motion, useReducedMotion } from "motion/react";
import { type ReactNode } from "react";
import { SPRING_LAYOUT } from "../motion.js";
import { cn } from "../utils.js";

export interface AspectRatioProps
  extends Omit<HTMLMotionProps<"div">, "children" | "layout" | "layoutDependency"> {
  children?: ReactNode;
  /** Width divided by height, for example 16 / 9. Must be finite and positive. */
  ratio?: number;
  /** Morph layout changes. Reduced motion always skips movement. */
  animated?: boolean;
  /** Classes for the content layer, such as alignment or padding. */
  contentClassName?: string;
}

export function AspectRatio({
  ratio = 1,
  animated = true,
  children,
  className,
  contentClassName,
  style,
  ...props
}: AspectRatioProps) {
  const reduce = useReducedMotion();
  const enabled = animated && !reduce;

  if (!Number.isFinite(ratio) || ratio <= 0) {
    throw new RangeError("AspectRatio: ratio must be a finite, positive number.");
  }

  return (
    <motion.div
      {...props}
      layout={enabled}
      transition={{ layout: SPRING_LAYOUT }}
      className={cn("relative w-full min-w-0 overflow-hidden", className)}
      style={{ ...style, aspectRatio: ratio }}
    >
      <div className={cn("absolute inset-0", contentClassName)}>{children}</div>
    </motion.div>
  );
}
