import type { Metadata } from "next";
import { JoinClient } from "./join-client";

/**
 * Where the button of an invite email leads (#1177). Public, and the same page for everyone: the
 * address in the invitation is what counts, so the link holds no code and is safe to forward.
 */
export const metadata: Metadata = {
  title: "Accept your invitation",
  robots: { index: false, follow: false },
};

export default function JoinPage() {
  return <JoinClient />;
}
