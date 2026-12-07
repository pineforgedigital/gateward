import { ImageResponse } from "next/og";

export const alt = "Gateward — Send and Collect Sensitive Client Files Privately";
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
              <div tw="flex h-12 w-12 items-center justify-center rounded-xl bg-[#4f46e5] text-white">
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                </svg>
              </div>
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
