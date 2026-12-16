import { NextResponse } from "next/server";
import { UNIFORM_UNAVAILABLE_BODY } from "@/lib/transfers/validation";

/**
 * Returns a JSON response with `Cache-Control: no-store` so sensitive metadata
 * or presigned URLs are never cached by browsers or intermediaries.
 */
export function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Returns a plain-text response with `Cache-Control: no-store`.
 */
export function textNoStore(
  body: string,
  status = 200,
  contentType = "text/plain; charset=utf-8",
): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Uniform 410 Gone response that never leaks whether a transfer ID existed,
 * expired, or was burned.
 */
export function unavailableResponse(): NextResponse {
  return jsonNoStore(UNIFORM_UNAVAILABLE_BODY, 410);
}
