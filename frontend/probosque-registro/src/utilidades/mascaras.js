// Máscaras de captura del formulario de registro (convocatorias).
// Una máscara limpia lo que la persona teclea ANTES de guardarlo: si escribe una letra en el
// teléfono, simplemente no aparece. Es como un middleware de Express que normaliza el body.
//
//   aplicarMascara(mascara, valor) → el valor ya limpio
//   errorDeMascara(mascara, valor) → mensaje si el valor (ya limpio) aún no tiene el formato

export const MASCARAS = {
  // 10 dígitos, como los teléfonos de México
  telefono: {
    limpiar: (v) => v.replace(/\D/g, "").slice(0, 10),
    error: (v) => (v && v.length !== 10 ? "El teléfono debe tener 10 dígitos." : ""),
    inputMode: "numeric",
    placeholder: "10 dígitos",
  },
  // Nombres y apellidos: solo letras (con acentos), espacios, punto, guion y apóstrofo
  nombre: {
    limpiar: (v) => v.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ .'-]/g, "").replace(/\s{2,}/g, " "),
    error: () => "",
  },
  // Claves y folios: en mayúsculas y sin espacios
  clave: {
    limpiar: (v) => v.toUpperCase().replace(/\s/g, ""),
    error: () => "",
  },
  // Listas de folios separados por coma: mayúsculas, se permiten coma y espacio
  folios: {
    limpiar: (v) => v.toUpperCase().replace(/[^A-Z0-9,\- ]/g, ""),
    error: () => "",
  },
  // Correo: sin espacios y en minúsculas
  correo: {
    limpiar: (v) => v.replace(/\s/g, "").toLowerCase(),
    error: (v) => (v && !/^[^@]+@[^@]+\.[a-z]{2,}$/.test(v) ? "Escribe un correo válido (ejemplo: nombre@dominio.mx)." : ""),
    inputMode: "email",
  },
};

export const aplicarMascara = (mascara, valor) => {
  const m = MASCARAS[mascara];
  return m && typeof valor === "string" ? m.limpiar(valor) : valor;
};

export const errorDeMascara = (mascara, valor) => MASCARAS[mascara]?.error(valor ?? "") ?? "";

// Máscara que le toca a un campo: la que diga el campo o, si no dice, la de su tipo
export const mascaraDe = (campo) =>
  campo.mascara ?? (campo.tipo === "tel" ? "telefono" : campo.tipo === "email" ? "correo" : undefined);
