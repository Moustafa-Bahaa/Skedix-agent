"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import ErrorScreen from "@/app/ErrorScreen";
import { Card } from "@/ui/Card";
import { Page } from "@/ui/Page";

/** One screen failed; the menu around it still works. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  return (
    <Page>
      <Card as="div">
        <ErrorScreen error={error} retry={() => startTransition(() => (router.refresh(), reset()))} />
      </Card>
    </Page>
  );
}
