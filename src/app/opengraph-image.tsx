import { ImageResponse } from "next/og";
import {
  GATEWARD_LOGO_INDIGO_LEFT_PATH,
  GATEWARD_LOGO_INDIGO_RIGHT_PATH,
  GATEWARD_LOGO_NAVY_PATH,
} from "@/components/ui/GatewardLogo";

export const alt = "Gateward | Send and Collect Sensitive Client Files Privately";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div tw="flex h-full w-full items-center justify-center bg-[#f7f9fc] p-12 text-[#0a2540]">
        <div tw="flex h-full w-full flex-col justify-between rounded-3xl border border-[#e3e8ee] bg-white p-14 shadow-sm">
          <div tw="flex items-center justify-between">
            <div tw="flex items-center">
              <svg
                width="48"
                height="48"
                viewBox="0 0 64 64"
                fill="none"
              >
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
                <g transform="translate(6.4 6.4) scale(0.8)">
                  <path d={GATEWARD_LOGO_INDIGO_LEFT_PATH} fill="#4F46E5" />
                  <path d={GATEWARD_LOGO_INDIGO_RIGHT_PATH} fill="#4F46E5" />
                  <path d={GATEWARD_LOGO_NAVY_PATH} fill="#0A2540" />
                </g>
              </svg>
              <span tw="ml-4 text-3xl font-bold tracking-tight text-[#0a2540]">
                Gateward
              </span>
            </div>
            <span tw="rounded-full bg-[#eef2ff] px-4 py-1.5 text-lg font-medium text-[#4f46e5]">
              gateward.dev
            </span>
          </div>

          <div tw="flex flex-col">
            <p tw="text-xl font-semibold text-[#4f46e5]">
              Zero-Knowledge Encrypted Client Exchange
            </p>
            <h1 tw="mt-3 text-5xl font-bold leading-tight tracking-tight text-[#0a2540]">
              Send and collect sensitive client files privately.
            </h1>
            <p tw="mt-5 text-2xl leading-relaxed text-[#425466]">
              Browser-encrypted transfers, zero-login File Requests, two-way
              Client Rooms, and signed deletion proof.
            </p>
          </div>

          <div tw="flex items-center justify-between border-t border-[#e3e8ee] pt-6">
            <div tw="flex items-center">
              <span tw="rounded-full bg-[#f3f6fa] px-4 py-2 text-lg font-medium text-[#0a2540]">
                Browser-side encryption
              </span>
              <span tw="ml-3 rounded-full bg-[#f3f6fa] px-4 py-2 text-lg font-medium text-[#0a2540]">
                Zero client sign-up
              </span>
              <span tw="ml-3 rounded-full bg-[#f3f6fa] px-4 py-2 text-lg font-medium text-[#0a2540]">
                Auto-deletes on schedule
              </span>
            </div>
            <span tw="text-base text-[#526075]">Pineforge Digital LLC</span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
