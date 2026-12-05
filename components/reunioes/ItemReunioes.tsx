"use client";
import Link from "next/link";
import { useT } from "@/hooks/i18n/useT";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { VideoCamera } from "@/lib/ui/icons";
export function ItemReunioes({ contatoId }: { contatoId: string }) {
  const t = useT();
  return (
    <DropdownMenuItem asChild>
      <Link href={`/app/reunioes?contato_id=${contatoId}`}>
        <VideoCamera size={16} aria-hidden />
        {t("Reuniões deste contato")}
      </Link>
    </DropdownMenuItem>
  );
}
