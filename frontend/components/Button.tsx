import type { ComponentProps } from "react";

const variants = {
  primary: "bg-accent px-5 text-on-accent hover:bg-accent-hover",
  secondary: "border border-control bg-background px-4 hover:bg-panel",
  icon: "w-11 border border-control bg-background hover:bg-panel",
};

export function Button({ variant = "secondary", type = "button", className = "", ...props }: ComponentProps<"button"> & { variant?: keyof typeof variants }) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50 ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
