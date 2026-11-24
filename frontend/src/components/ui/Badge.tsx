import React from 'react';

interface BadgeProps {
  variant: 'orange' | 'neutral' | 'red' | 'green';
  children: React.ReactNode;
}

const styles = {
  orange: 'bg-orange-50 text-orange-700 border-orange-200',
  neutral: 'bg-gray-100 text-gray-700 border-gray-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  green: 'bg-[#E6F6EE] text-[#00A859] border-emerald-200',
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
