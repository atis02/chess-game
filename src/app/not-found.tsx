import { ErrorScreen } from "@/components/game/states";

export default function NotFound() {
  return <ErrorScreen title="Страница не найдена" message="Такой страницы не существует." />;
}
