import { Blobatar } from '@blobatar/react';
import { normalizeIconColor } from './colors.js';
import 'blobatar/motion.css';

export function BlobatarAvatar({ seed, color, size, className }: Readonly<{
  seed: string;
  color?: string;
  size?: number;
  className?: string;
}>) {
  const swatch = normalizeIconColor(color) ?? color;
  const palette = swatch && (swatch === 'text' || /^#[0-9a-f]{6}$/iu.test(swatch)) ? avatarPalette(swatch) : undefined;
  return <Blobatar name={`setsuna-agent-${seed}`} size={size} background="circle"
    palette={palette} animate="hover" className={className} aria-hidden="true" />;
}

function avatarPalette(color: string) {
  const head = color === 'text' ? '#4b5563' : color;
  const rgb = Number.parseInt(head.slice(1), 16);
  const channels = [rgb >> 16, (rgb >> 8) & 255, rgb & 255];
  const bg = '#' + channels.map((channel) => Math.round(channel * 0.2 + 204).toString(16).padStart(2, '0')).join('');
  // Use relative luminance to keep the eyes legible with light and dark custom swatches.
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return { head, bg, eye: luminance >= 0.179 ? '#000000' : '#ffffff' };
}
