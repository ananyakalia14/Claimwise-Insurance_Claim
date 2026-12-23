import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL || "http://127.0.0.1:8080";

export async function GET(request: NextRequest) {
  try {
    const headers = new Headers();
    const cookie = request.headers.get("cookie");
    if (cookie) headers.set("cookie", cookie);
    const authorization = request.headers.get("authorization");
    if (authorization) headers.set("authorization", authorization);

    const backendResponse = await fetch(`${BACKEND_URL}/api/auth/me`, {
      headers,
      cache: "no-store",
    });
    const payload = await backendResponse.json().catch(() => ({
      status: "error",
      message: "Invalid response from ClaimWise backend.",
    }));
    return NextResponse.json(payload, { status: backendResponse.status });
  } catch {
    return NextResponse.json(
      { status: "error", message: "Failed to reach ClaimWise backend." },
      { status: 502 }
    );
  }
}
