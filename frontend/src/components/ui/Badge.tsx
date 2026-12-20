import React from 'react';

interface BadgeProps {
  variant: 'orange' | 'neutral' | 'red' | 'green';
  children: React.ReactNode;
}

const styles = {
  orange: 'bg-amber-50 text-amber-700 border-amber-200/80',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200/80',
  red: 'bg-red-50 text-red-700 border-red-200/80',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
};

export function Badge({ variant, children }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[variant]}`}
    >
      {children}
    </span>
  );
}
