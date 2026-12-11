// Un mismo elemento puede existir como el del sistema (con ID real) y como el que trae cada equipo de fábrica
// (ID temporal «seed-element-au»). Esta clave los reconoce como el mismo: Au = Oro, Ag = Plata, etc.
const KNOWN = new Map(
  Object.entries({
    ag: "ag", plata: "ag",
    au: "au", oro: "au",
    cu: "cu", cobre: "cu",
    pb: "pb", plomo: "pb",
    zn: "zn", zinc: "zn",
    sb: "sb", antimonio: "sb",
    bi: "bi", bismuto: "bi"
  })
);

const plain = (value?: string | null) =>
  (value ?? "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function elementKey(item: { name?: string | null; symbol?: string | null }) {
  const symbol = plain(item.symbol);
  const name = plain(item.name);
  return KNOWN.get(symbol) ?? KNOWN.get(name) ?? symbol ?? name;
}
