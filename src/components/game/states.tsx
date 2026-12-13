import Link from "next/link";
import { Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export function FullPageSpinner({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center gap-3 py-24 text-muted-foreground">
      <Loader2 className="size-5 animate-spin" /> {label}
    </div>
  );
}

export function ErrorScreen({ title, message, children }: { title: string; message: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-4 py-20 text-center">
      <div className="grid size-12 place-items-center rounded-full bg-warning/15 text-warning">
        <TriangleAlert className="size-6" />
      </div>
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="text-muted-foreground">{message}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {children}
        <Button asChild variant="secondary">
          <Link href="/">Back to home</Link>
        </Button>
      </div>
    </div>
  );
}
