"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/lib/stores/auth-store";

type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    const view = useAuthStore(state => state.user?.impersonation);
    const filter = type === "search" || /search/i.test(String(props.placeholder || ""));
    return (
      <input
        type={type}
        className={cn(
          "flex h-11 w-full rounded-xl border border-input bg-background px-4 py-2 text-sm shadow-sm ring-offset-background transition-all duration-200 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:border-primary disabled:cursor-not-allowed disabled:opacity-50 autofill:bg-background autofill:text-foreground [&:-webkit-autofill]:bg-background [&:-webkit-autofill]:shadow-[0_0_0_30px_hsl(var(--background))_inset]",
          className
        )}
        ref={ref}
        {...props}
        readOnly={props.readOnly || (!!view && !filter)}
        disabled={props.disabled || (!!view && ["file", "checkbox", "radio"].includes(type || ""))}
      />
    );
  }
);
Input.displayName = "Input";

export { Input };
