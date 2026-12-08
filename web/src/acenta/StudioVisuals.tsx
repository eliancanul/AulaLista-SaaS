/** Editorial SVG illustrations & crisp iconography for Acenta studio views. */

import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function IconBase({
  size = 16,
  children,
  ...rest
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

/* ============================================================================
   Editorial Icons (1.8px stroke, warm rounded geometry)
   ============================================================================ */

export function ShieldLockIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3 5 6v6c0 4.6 3 7.8 7 9 4-1.2 7-4.4 7-9V6l-7-3Z" />
      <path d="m9.5 12.2 1.8 1.8 3.6-3.8" />
    </IconBase>
  );
}

export function SparklesIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 3l1.7 4.7L18.5 9.5l-4.8 1.8L12 16l-1.7-4.7-4.8-1.8 4.8-1.8L12 3Z" />
      <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
    </IconBase>
  );
}

export function ScanDocIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M4 7V5a2 2 0 0 1 2-2h2" />
      <path d="M20 7V5a2 2 0 0 0-2-2h-2" />
      <path d="M4 17v2a2 2 0 0 0 2 2h2" />
      <path d="M20 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 12h10" />
      <path d="M9 8.5h6" />
      <path d="M9 15.5h4" />
    </IconBase>
  );
}

export function ChatTurnsIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.8-.3-4-.9L3 21l1.4-5.2A8.5 8.5 0 1 1 21 12Z" />
      <path d="M8.5 11.5h7" />
      <path d="M8.5 14.5h4.5" />
    </IconBase>
  );
}

export function WorksheetIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M14.5 3H6.5A2 2 0 0 0 4.5 5v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
      <path d="M8.5 13h7" />
      <path d="M8.5 16.5h4.5" />
    </IconBase>
  );
}

export function PrinterIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M6 9V4h12v5" />
      <rect x="4" y="9" width="16" height="8" rx="2" />
      <path d="M6 15h12v5H6z" />
      <circle cx="17" cy="12" r="0.8" fill="currentColor" stroke="none" />
    </IconBase>
  );
}

export function BudgetIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M14.8 9.2c-.5-.8-1.5-1.2-2.8-1.2-1.7 0-2.8.8-2.8 2 0 2.5 5.6 1.2 5.6 4 0 1.2-1.2 2-2.9 2-1.4 0-2.4-.5-3-1.3" />
      <path d="M12 6.5v11" />
    </IconBase>
  );
}

export function CrownIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 17.5 5.2 8l4.3 3.8L12 6l2.5 5.8L18.8 8 21 17.5H3Z" />
      <path d="M4 20h16" />
    </IconBase>
  );
}

export function SchoolBuildingIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 21h18" />
      <path d="M5 21V9.5L12 5l7 4.5V21" />
      <path d="M9.5 21v-5.5h5V21" />
      <path d="M12 10.5h.01" />
    </IconBase>
  );
}

export function CheckCircleIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.7 12.2 2.2 2.2 4.4-4.6" />
    </IconBase>
  );
}

export function InfinityIcon(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8Z" />
    </IconBase>
  );
}
