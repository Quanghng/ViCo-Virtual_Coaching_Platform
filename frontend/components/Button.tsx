import type { ComponentProps } from "react";

const variants = {
  primary: "bg-accent px-5 text-on-accent hover:bg-accent-hover",
  /** On a `banner`, where the accent would not stand out. */
  highlight: "bg-mark px-5 text-mark-edge hover:bg-white",
  secondary: "border border-control bg-background px-4 text-foreground hover:bg-panel",
  icon: "w-11 border border-control bg-background hover:bg-panel",
};

/** Also for links that look like a button. */
export function buttonClass(variant: keyof typeof variants = "secondary", className = "") {
  return `inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${variants[variant]} ${className}`;
}

export function Button({ variant, type = "button", className, ...props }: ComponentProps<"button"> & { variant?: keyof typeof variants }) {
  return (
    <button
      type={type}
      className={buttonClass(variant, className)}
      {...props}
    />
  );
}
