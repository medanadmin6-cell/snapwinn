import type { SVGProps } from "react";

/** Stroke sports icons — same weight as Lucide, used in the sport tabs. */
function Icon({ children, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  );
}

export function SportIcon({ id, className }: { id: string; className?: string }) {
  switch (id) {
    case "football":
      return (
        <Icon className={className}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3v18" />
          <path d="M3.6 8.5h16.8" />
          <path d="M3.6 15.5h16.8" />
        </Icon>
      );
    case "basketball":
      return (
        <Icon className={className}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3c3 3.2 4.5 6.5 4.5 9s-1.5 5.8-4.5 9" />
          <path d="M12 3c-3 3.2-4.5 6.5-4.5 9s1.5 5.8 4.5 9" />
          <path d="M4 9.5h16" />
          <path d="M4 14.5h16" />
        </Icon>
      );
    case "tennis":
      return (
        <Icon className={className}>
          <circle cx="12" cy="12" r="9" />
          <path d="M6 5.5c4 2 6.5 5.2 8 13" />
          <path d="M18 5.5c-4 2-6.5 5.2-8 13" />
        </Icon>
      );
    case "cricket":
      return (
        <Icon className={className}>
          <path d="M7 21 17 4" />
          <path d="M9.2 21h4.2" />
          <circle cx="17.5" cy="6.5" r="2.2" />
        </Icon>
      );
    case "rugby":
      return (
        <Icon className={className}>
          <ellipse cx="12" cy="12" rx="10" ry="6.5" transform="rotate(-35 12 12)" />
          <path d="M8 9.5 16 14.5" />
          <path d="M7.5 12.2 15.5 17" />
        </Icon>
      );
    case "esports":
      return (
        <Icon className={className}>
          <rect x="3" y="8" width="18" height="10" rx="3" />
          <path d="M8 13h2M9 12v2" />
          <path d="M15 12.5h.01M17.5 13.5h.01" />
          <path d="M8 8V6.5A2.5 2.5 0 0 1 10.5 4h3A2.5 2.5 0 0 1 16 6.5V8" />
        </Icon>
      );
    case "boxing":
      return (
        <Icon className={className}>
          <path d="M7 8h8a4 4 0 0 1 4 4v3a3 3 0 0 1-3 3H10a5 5 0 0 1-5-5V11a3 3 0 0 1 2-2.8" />
          <path d="M7 8V6.5A2.5 2.5 0 0 1 9.5 4H12" />
          <path d="M10 18v2" />
        </Icon>
      );
    case "volleyball":
      return (
        <Icon className={className}>
          <circle cx="12" cy="12" r="9" />
          <path d="M5 8c3 1 6 1 9-1" />
          <path d="M4.8 14c3.5-1 8-1 14.2 1.5" />
          <path d="M12 3c1.8 3 2.6 6.5 2.4 10.5S13 20 12 21" />
        </Icon>
      );
    default:
      return (
        <Icon className={className}>
          <circle cx="12" cy="12" r="9" />
        </Icon>
      );
  }
}
