"use client";

import { useEffect } from "react";
import { useConfirm } from "@/components/confirm-dialog";
import { answerRemovalsWith, removalText } from "@/lib/removal-question";

/**
 * The question before a ♡ switched off deletes something of the user's own (#1039). Once for all app pages,
 * so every list that uses `changeFreshPolish` asks without a dialog of its own.
 */
export function RemovalQuestionDialog() {
  const { confirm, dialog } = useConfirm();
  useEffect(
    () =>
      answerRemovalsWith((polish, details) =>
        confirm({
          title: `Take ${polish.brand} ${polish.name} off your wishlist?`,
          description: removalText(details),
          confirmLabel: "Remove",
          cancelLabel: "Keep it",
          destructive: true,
        })
      ),
    [confirm]
  );
  return dialog;
}
