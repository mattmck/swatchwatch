import { AppShell } from "@/components/app-shell";
import { RemovalQuestionDialog } from "@/components/removal-question-dialog";
import { RequireAuth } from "@/components/require-auth";

export default function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <RequireAuth>
      <AppShell>{children}</AppShell>
      <RemovalQuestionDialog />
    </RequireAuth>
  );
}
