import { Button } from "@/components/ui/button";

/** Taking over an external device's song is a deliberate action. */
export default function PlayHereButton({ onClick }: { onClick: () => void }) {
  return (
    <Button size="sm" className="h-8 rounded-full text-xs font-bold text-black" onClick={onClick}>
      Play here instead
    </Button>
  );
}
