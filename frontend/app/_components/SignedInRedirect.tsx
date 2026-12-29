"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { useCurrentUser } from "@/lib/hooks/useCurrentUser";

/** The session lives in the browser, so the server cannot redirect. */
export function SignedInRedirect() {
  const router = useRouter();
  const user = useCurrentUser();
  const signedIn = !!user.data && !user.isError;

  useEffect(() => {
    if (signedIn) router.replace("/submissions");
  }, [signedIn, router]);

  return null;
}
