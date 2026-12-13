import { HomeClient } from "./home-client";
import { Link2, Lock, RefreshCw, Zap } from "lucide-react";

const steps = [
  { icon: Zap, title: "Создайте партию", text: "Выберите контроль времени и имя. Без аккаунта, почты и пароля." },
  { icon: Link2, title: "Отправьте ссылку", text: "Скопируйте приглашение и отправьте другу в любом мессенджере." },
  { icon: RefreshCw, title: "Играйте вживую", text: "Ходы мгновенно появляются на обоих экранах. Можно закрыть вкладку и вернуться позже." },
  { icon: Lock, title: "Только для вас двоих", text: "Каждое место защищено секретным ключом. Никто посторонний не займёт ваше место." },
];

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-16">
      <section className="grid items-center gap-10 py-6 md:py-16 lg:grid-cols-[1.1fr_1fr]">
        <div className="animate-fade-in-up">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card/70 px-3 py-1 text-xs text-muted-foreground">
            <span className="size-1.5 rounded-full bg-success" /> Бесплатно · Без регистрации · Работает в любой стране
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-6xl">
            Шахматы с другом —
            <br />
            <span className="text-success">одна ссылка.</span>
          </h1>
          <p className="mt-4 max-w-xl text-base sm:text-lg text-muted-foreground">
            Создайте частную партию, отправьте приглашение и играйте в реальном времени — с часами, предложением ничьей,
            историей ходов и сохранёнными результатами.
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
