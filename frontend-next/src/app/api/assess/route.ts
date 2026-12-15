import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://127.0.0.1:8080";

export const maxDuration = 150;

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const headers = new Headers();

    const cookie = request.headers.get("cookie");
    if (cookie) {
      headers.set("cookie", cookie);
    }
    const auth = request.headers.get("authorization");
    if (auth) {
      headers.set("authorization", auth);
    }

    const backendResponse = await fetch(`${BACKEND_URL}/api/assess`, {
      method: "POST",
      headers,
      body: formData,
      signal: AbortSignal.timeout(140_000),
    });

    const data = await backendResponse.json().catch(() => ({
      status: "error",
      message: "Invalid response from ClaimWise backend.",
    }));

    return NextResponse.json(data, { status: backendResponse.status });
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? "Assessment request timed out while waiting for AgentiQX."
        : "Failed to reach ClaimWise backend for assessment.";
    return NextResponse.json(
      { status: "error", message },
      { status: 502 }
    );
  }
}
