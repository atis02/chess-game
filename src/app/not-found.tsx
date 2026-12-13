import { ErrorScreen } from "@/components/game/states";

export default function NotFound() {
  return <ErrorScreen title="Page not found" message="The page you were looking for does not exist." />;
}
