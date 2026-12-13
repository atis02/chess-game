import { HomeClient } from "./home-client";
import { Link2, Lock, RefreshCw, Zap } from "lucide-react";

const steps = [
  { icon: Zap, title: "Create a game", text: "Pick a time control and your name. No account, no email, no password." },
  { icon: Link2, title: "Send one link", text: "Copy the invitation link and send it to your friend in any messenger." },
  { icon: RefreshCw, title: "Play in real time", text: "Moves appear instantly on both screens. Close the tab and come back any time." },
  { icon: Lock, title: "Private by design", text: "Secret tokens guard every seat. Nobody else can take your place at the board." },
];

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-16">
      <section className="grid items-center gap-10 py-10 md:py-16 lg:grid-cols-[1.1fr_1fr]">
        <div className="animate-fade-in-up">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1 text-xs text-muted-foreground">
            <span className="size-1.5 rounded-full bg-success" /> Free · No registration · Works worldwide
          </p>
          <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
            Chess with your friend,
            <br />
            <span className="text-success">one link away.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            Create a private game, share the invitation, and play a full game of chess in real time — with clocks,
            draw offers, move history and permanent results.
          </p>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2">
            {steps.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-success">
                  <Icon className="size-4.5" />
                </span>
                <div>
                  <div className="font-medium text-foreground">{title}</div>
                  <div className="text-sm text-muted-foreground">{text}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <HomeClient />
      </section>
    </div>
  );
}
