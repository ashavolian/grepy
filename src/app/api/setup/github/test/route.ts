import { NextResponse } from "next/server";

export async function POST(req: Request) {
  try {
    const { token } = await req.json();
    if (!token) {
      return NextResponse.json({ success: false, error: "Token required" });
    }

    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
      },
    });

    if (!res.ok) {
      return NextResponse.json({ success: false, error: "Invalid token" });
    }

    const data = await res.json();
    return NextResponse.json({ success: true, user: data.login });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message });
  }
}
