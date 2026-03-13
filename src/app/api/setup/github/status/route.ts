import { NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";

export async function GET() {
  try {
    const token = await getSetting("github.token");
    if (!token) {
      return NextResponse.json({ connected: false });
    }

    // Verify the token works
    const res = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github.v3+json",
      },
    });

    if (!res.ok) {
      return NextResponse.json({ connected: false });
    }

    const data = await res.json();
    return NextResponse.json({
      connected: true,
      username: data.login,
      name: data.name,
      avatar: data.avatar_url,
    });
  } catch {
    return NextResponse.json({ connected: false });
  }
}
