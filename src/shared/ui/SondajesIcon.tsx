import rig from "@/assets/sondajes-rig.png";

// Logo de sondajes (perforadora). Se pinta con el color del texto actual, igual que los iconos de lucide,
// así respeta el tema y el estado activo del menú. Imagen de 128px, muy liviana.
export function SondajesIcon({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 bg-current ${className}`}
      style={{
        width: size,
        height: size,
        WebkitMaskImage: `url(${rig})`,
        maskImage: `url(${rig})`,
        WebkitMaskRepeat: "no-repeat",
        maskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
        maskPosition: "center",
        WebkitMaskSize: "contain",
        maskSize: "contain"
      }}
    />
  );
}
