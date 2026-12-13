"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

/** Clean white rounded panels; one bold game font for titles. */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-3xl bg-white/95 p-5 shadow-[0_6px_0_rgba(0,0,0,0.08),0_12px_32px_rgba(15,23,42,0.18)] ${className}`}>
      {children}
    </div>
  );
}

export function Title({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <h2 className={`font-display text-2xl text-slate-800 ${className}`}>{children}</h2>;
}

type Variant = "primary" | "gold" | "ghost" | "danger";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-green-500 text-white shadow-[0_4px_0_#15803d] hover:bg-green-400",
  gold: "bg-yellow-400 text-yellow-950 shadow-[0_4px_0_#a16207] hover:bg-yellow-300",
  ghost: "bg-slate-100 text-slate-700 shadow-[0_4px_0_#cbd5e1] hover:bg-slate-50",
  danger: "bg-red-500 text-white shadow-[0_4px_0_#991b1b] hover:bg-red-400",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`font-display rounded-2xl px-5 py-2.5 text-lg transition active:translate-y-[3px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0 ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-bold text-slate-700 ${className}`}>
      {children}
    </span>
  );
}

export function GoldCoin({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden>
      <circle cx="10" cy="10" r="8.5" fill="#facc15" stroke="#a16207" strokeWidth="2" />
      <circle cx="10" cy="10" r="4.5" fill="none" stroke="#a16207" strokeWidth="1.5" />
    </svg>
  );
}

export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-20 z-50 -translate-x-1/2 rounded-2xl bg-slate-900/90 px-5 py-2.5 font-display text-lg text-white shadow-lg">
      {message}
    </div>
  );
}

/** Chunky rounded game button with a 3D bottom edge and an optional red badge. */
export function BigButton({
  onClick, label, icon, color, edge, badge, wide = false,
}: {
  onClick: () => void; label: string; icon: ReactNode; color: string; edge: string; badge?: boolean; wide?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`font-display pointer-events-auto relative flex flex-col items-center justify-center rounded-2xl border-[3px] border-white text-white transition active:translate-y-[5px] active:shadow-none ${
        wide
          ? "h-[4.5rem] w-28 sm:h-24 sm:w-36 short:h-16 short:w-24"
          : "h-[4.5rem] w-[4.5rem] sm:h-24 sm:w-24 short:h-16 short:w-16"
      }`}
      style={{ background: color, boxShadow: `0 6px 0 ${edge}, 0 10px 18px rgba(0,0,0,0.25)` }}
    >
      <span className="text-3xl sm:text-4xl short:text-2xl">{icon}</span>
      <span className="text-sm leading-none drop-shadow-[0_2px_0_rgba(0,0,0,0.35)] sm:text-lg short:text-sm">{label}</span>
      {badge && (
        <span className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full border-2 border-white bg-red-500 shadow" aria-label="Something new" />
      )}
    </button>
  );
}
