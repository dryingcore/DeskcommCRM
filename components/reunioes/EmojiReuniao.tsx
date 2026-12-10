import Image from "next/image";
import { cn } from "@/lib/utils";

const ARQUIVOS: Record<string, string> = {
  "👍": "1f44d",
  "👏": "1f44f",
  "❤️": "2764",
  "😂": "1f602",
  "🎉": "1f389",
  "🤔": "1f914",
  "✋": "270b",
};

export function EmojiReuniao({ emoji, className }: { emoji: string; className?: string }) {
  const arquivo = ARQUIVOS[emoji];
  return (
    <span
      className={cn("relative inline-flex size-8 shrink-0 align-middle", className)}
      aria-hidden="true"
    >
      {arquivo ? (
        <>
          <Image
            src={`/reunioes/emojis/${arquivo}.svg`}
            alt=""
            width={32}
            height={32}
            unoptimized
            loading="eager"
            draggable={false}
            className="size-full"
          />
          <span className="sr-only">{emoji}</span>
        </>
      ) : (
        emoji
      )}
    </span>
  );
}
