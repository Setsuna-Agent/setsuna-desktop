// Adapted from beUI (MIT): https://beui.dev
import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// Treat the host geometry tokens in theme.css like built-in Tailwind sizes
// so an explicit className can replace the component default in either direction.
const twMerge = extendTailwindMerge({
  extend: { theme: { spacing: ["control"], radius: ["chip", "control", "card", "window"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
