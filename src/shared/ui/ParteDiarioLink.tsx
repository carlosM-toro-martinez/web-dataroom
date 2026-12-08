import { ClipboardList } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";

// El parte diario se llena y se revisa en Administración, el sistema central.
const PARTE_DIARIO_URL = "https://marte.encuentrass.lat/tareas";

export function ParteDiarioLink({ className, onClick }: { className: string; onClick?: () => void }) {
  const { user } = useAuth();
  if (!user || user.role === "VISITANTE") return null;

  return (
    <a href={PARTE_DIARIO_URL} target="_blank" rel="noopener noreferrer" className={className} onClick={onClick}>
      <ClipboardList size={17} />
      Mi parte diario
    </a>
  );
}
