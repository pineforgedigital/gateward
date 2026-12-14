export const GATEWARD_LOGO_INDIGO_LEFT_PATH =
  "M 9 9 L 21 9 C 24.57 9 27.65 9.45 30.27 10.38 C 28.05 11.55 26.2 13.25 24.85 15.37 C 23.65 15.12 22.37 15 21 15 L 15 15 L 15 48 L 22 44.5 L 22 48.5 L 9 55 Z";

export const GATEWARD_LOGO_INDIGO_RIGHT_PATH =
  "M 38.52 16.97 C 40.88 20.83 42 26.14 42 33 L 42 48.5 L 36 45.5 L 36 33 C 36 27.67 34.92 23.53 32.88 20.56 C 34.45 18.85 36.35 17.6 38.52 16.97 Z";

export const GATEWARD_LOGO_NAVY_PATH =
  "M 55 9 L 43 9 C 28.5 9 22 16.5 22 33 L 22 48.5 L 28 45.5 L 28 33 C 28 21 33.5 15 43 15 L 49 15 L 49 48 L 42 44.5 L 42 48.5 L 55 55 Z";

export interface GatewardLogoProps {
  className?: string;
  variant?: "bare" | "tile";
  tone?: "light" | "dark";
}

/**
 * Gateward's interlocking archway brand mark rendered strictly as pure SVG paths
 * with zero mask IDs so multiple instances render cleanly across light, dark, and SSR contexts.
 */
export function GatewardLogo({
  className = "h-7 w-7",
  variant = "bare",
  tone = "light",
}: GatewardLogoProps) {
  const indigoFill = tone === "dark" ? "#6366F1" : "#4F46E5";
  const navyFill = tone === "dark" ? "#F8FAFC" : "#0A2540";

  const markPaths = (
    <>
      <path d={GATEWARD_LOGO_INDIGO_LEFT_PATH} fill={indigoFill} />
      <path d={GATEWARD_LOGO_INDIGO_RIGHT_PATH} fill={indigoFill} />
      <path d={GATEWARD_LOGO_NAVY_PATH} fill={navyFill} />
    </>
  );

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 64 64"
      fill="none"
      className={className}
    >
      {variant === "tile" ? (
        <>
          <rect
            x="1.5"
            y="1.5"
            width="61"
            height="61"
            rx="14"
            fill="#FFFFFF"
            stroke="#E2E8F0"
            strokeWidth="1.5"
          />
          <g transform="translate(6.4 6.4) scale(0.8)">{markPaths}</g>
        </>
      ) : (
        markPaths
      )}
    </svg>
  );
}
