import type { ReactNode } from 'react';

interface NeedInputTextProps {
  text: string;
  className?: string;
}

export function NeedInputText({ text, className = '' }: NeedInputTextProps) {
  const parts = text.split(/(\[NEED INPUT[^\]]*\])/gi);

  return (
    <span className={className}>
      {parts.map((part, idx): ReactNode => {
        if (/^\[NEED INPUT[^\]]*\]$/i.test(part)) {
          return (
            <span
              key={idx}
              className="inline-block bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 rounded px-1.5 py-0.5 mx-0.5 font-mono text-xs font-medium"
            >
              {part}
            </span>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}
