import React from 'react';
import { motion } from 'motion/react';

interface LiveSignalIndicatorProps {
  variant: 'green' | 'red' | 'amber';
  label: string;
  compact?: boolean;
}

export default function LiveSignalIndicator({
  variant,
  label,
  compact = false,
}: LiveSignalIndicatorProps) {
  const isGreen = variant === 'green';
  const isAmber = variant === 'amber';
  const strokeColor = isGreen ? '#10B981' : isAmber ? '#F59E0B' : '#EF4444';
  const textClass = isGreen
    ? 'text-emerald-600 dark:text-emerald-400'
    : isAmber
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-red-600 dark:text-red-400';

  return (
    <span
      className={`inline-flex items-center gap-2 font-medium whitespace-nowrap ${
        compact ? 'text-[11px]' : 'text-xs'
      } ${textClass}`}
    >
      <span
        className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        {/* Animated Red/Green 3D Equalizer Bars + Expanding Wave Ring */}
        <svg viewBox="0 0 20 20" className="h-4 w-4 overflow-visible">
          <motion.circle
            cx="10"
            cy="10"
            r="7"
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.4"
            initial={{ scale: 0.65, opacity: 0.85 }}
            animate={{ scale: [0.65, 1.25], opacity: [0.85, 0] }}
            transition={{
              duration: isGreen ? 1.6 : 1.15,
              repeat: Infinity,
              ease: 'easeOut',
            }}
            style={{ transformOrigin: '10px 10px' }}
          />
          <motion.rect
            x="4"
            y="7"
            width="2.2"
            height="6"
            rx="1.1"
            fill={strokeColor}
            animate={{ scaleY: [0.55, 1.15, 0.65] }}
            transition={{
              duration: isGreen ? 0.9 : 0.65,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
            style={{ transformOrigin: '5.1px 10px' }}
          />
          <motion.rect
            x="8.9"
            y="4.5"
            width="2.2"
            height="11"
            rx="1.1"
            fill={strokeColor}
            animate={{ scaleY: [1.05, 0.45, 1.05] }}
            transition={{
              duration: isGreen ? 1.1 : 0.75,
              repeat: Infinity,
              ease: 'easeInOut',
              delay: 0.15,
            }}
            style={{ transformOrigin: '10px 10px' }}
          />
          <motion.rect
            x="13.8"
            y="6.5"
            width="2.2"
            height="7"
            rx="1.1"
            fill={strokeColor}
            animate={{ scaleY: [0.6, 1.1, 0.5] }}
            transition={{
              duration: isGreen ? 0.95 : 0.7,
              repeat: Infinity,
              ease: 'easeInOut',
              delay: 0.28,
            }}
            style={{ transformOrigin: '14.9px 10px' }}
          />
        </svg>
      </span>
      <span className="tabular-nums">{label}</span>
    </span>
  );
}
