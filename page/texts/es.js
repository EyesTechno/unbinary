import phrases from "./es-phrases.js";

const plural = (count, one, many) => `${count.toLocaleString("es")} ${count === 1 ? one : many}`;

export default {
  pageTitle: "Compara dos archivos de Word, Excel o PDF sin subirlos",
  locale: "es_ES",
  description:
    "Mira qué cambió entre dos versiones de un archivo de Word, Excel, PowerPoint, PDF u OpenDocument. Gratis, sin cuenta, y los archivos no salen de tu navegador.",
  shareAlt: "Un contrato con la línea antigua en rojo y la nueva en verde, y las palabras que cambiaron marcadas",
  noScript: "Esta página necesita JavaScript para leer los archivos en tu navegador.",
  title: "Mira qué cambió entre dos archivos",
  lead: "Word, Excel, PowerPoint, PDF, OpenDocument y más. Los archivos se leen en tu navegador: no se sube nada.",
  before: "Versión antigua",
  after: "Versión nueva",
  choose: "Elige un archivo, o suéltalo o pégalo aquí",
  swap: "Intercambiar los dos archivos",
  examples: "¿No tienes archivos a mano? Mira un ejemplo:",
  language: "Idioma",
  cancel: "Cancelar",
  pasted: "texto pegado",
  saved: (date) => `Guardado el ${date.toLocaleString("es", { dateStyle: "medium", timeStyle: "short" })}`,

  oneMore: { before: "Ahora elige la versión antigua.", after: "Ahora elige la versión nueva." },
  twoAtMost: "Elige dos archivos como mucho.",
  folder: "Eso es una carpeta. Elige los archivos que tiene dentro.",
  reading: (name) => `Leyendo ${name}…`,
  comparing: "Comparando…",
  stopped: {
    cancelled: "Cancelado.",
    time: "Tardó más de 30 segundos y la página lo paró. La línea de comandos de unbinary es más rápida con archivos grandes.",
    memory: "Estos archivos necesitan más memoria de la que el navegador da a una página.",
    load: "Una parte de esta página no se cargó. Revisa tu conexión y vuelve a cargarla.",
  },

  identical: "Los dos archivos son idénticos.",
  sameText: "El texto es el mismo, pero los archivos no.",
  sameAll:
    "Todo lo que esta página sabe leer es igual. Los archivos no son idénticos, algo normal si uno se volvió a guardar.",
  changes: ({ changed, added, removed, moved }) => {
    const parts = [
      changed && plural(changed, "línea cambiada", "líneas cambiadas"),
      added && plural(added, "nueva", "nuevas"),
      removed && plural(removed, "quitada", "quitadas"),
      moved && plural(moved, "movida", "movidas"),
    ].filter(Boolean);
    return `${parts.join(", ").replace(/^([\d.]+) (nuev|quit|movid)/, (_, count, word) => `${count} ${count === "1" ? "línea" : "líneas"} ${word}`)}.`;
  },
  where: "Dónde",
  mainText: "texto principal",
  others: (count) => `${count} más`,
  result: "Cambios",
  row: "Fila",
  removed: "Quitado: ",
  added: "Nuevo: ",
  moved: "Movido: ",
  left: (count, isUp) =>
    `${plural(count, "línea se movió", "líneas se movieron")} de aquí hacia ${isUp ? "arriba" : "abajo"}`,
  arrived: (isUp) => `Movido aquí desde más ${isUp ? "abajo" : "arriba"}`,
  equal: (count) => plural(count, "línea sin cambios", "líneas sin cambios"),
  show: "Mostrar",
  more: "Mostrar más cambios",
  rest: (count) => ` … y ${plural(count, "carácter más", "caracteres más")} en esta línea`,
  copy: "Copiar los cambios",
  copied: "Copiado.",
  notCopied: "El navegador no dejó copiar a la página. Puedes descargarlos.",
  download: "Descargar",
  reportTitle: (before, after) => `Cambios entre ${before} y ${after}`,
  fileEnd: "cambios",
  cut: (count) => `Hay más cambios. Aquí solo están las primeras ${count.toLocaleString("es")} líneas.`,
  madeWith: "Hecho con",

  partsTitle: (count) =>
    `Detalles técnicos: ${plural(count, "parte de dentro del archivo es distinta", "partes de dentro del archivo son distintas")}`,
  partsText:
    "Un archivo de Word, Excel o PowerPoint es un paquete de archivos pequeños. Estos cambiaron. Algunos cambian cada vez que alguien guarda el archivo.",
  pagesTitle: (count) =>
    `Detalles técnicos: ${plural(count, "página del PDF está dibujada de otra forma", "páginas del PDF están dibujadas de otra forma")}`,
  pagesText:
    "Aquí están las que tienen cambios en el texto, y también cambios que el texto no muestra, como una línea o un color.",
  page: (number) => `Página ${number}`,
  partKinds: { changed: "", added: " (nueva)", removed: " (quitada)" },
  partNames: {
    picture: "imagen",
    theme: "colores y fuentes",
    chart: "gráfico",
    macros: "macros",
    shown: "texto y formatos",
    saved: "ajustes y propiedades, como las fechas",
  },
  seenParts: {
    picture: (count) => plural(count, "imagen", "imágenes"),
    chart: (count) => plural(count, "gráfico", "gráficos"),
    theme: () => "los colores y fuentes del diseño",
    macros: () => "las macros",
  },
  alsoDifferent: (names) => `También es distinto: ${names.join(", ")}. La página no muestra qué cambió ahí.`,
  looks: (pages) =>
    `${pages.length === 1 ? "La página" : "Las páginas"} ${pages.slice(0, 20).join(", ")}${pages.length > 20 ? "…" : ""} ${pages.length === 1 ? "tiene otro aspecto" : "tienen otro aspecto"} con el mismo texto. Puede ser una línea, un color o una fuente.`,
  onlySaved:
    "Solo cambiaron las propiedades o los ajustes, como la fecha. Es normal si alguien abrió el archivo y lo volvió a guardar.",
  onlyLook:
    "Cambió algo que esta página no muestra. Puede ser dónde está algo en la página, un formato en un tipo de archivo en el que la página no los muestra, o algo pequeño que el programa escribe al guardar.",
  tracked: { added: "añadido", deleted: "borrado" },
  hasTracked: ([before, after]) =>
    `${before && after ? "Las dos versiones tienen" : `La versión ${before ? "antigua" : "nueva"} tiene`} control de cambios. Lo que añade está subrayado y lo que borra está tachado.`,
  heading: (level) => `Título ${level}`,
  item: "Lista",
  phrases,

  unreadable: (name, reason) => `No se pudo leer ${name}: ${reason}.`,
  reasons: [
    [/^the ZIP directory is (missing|damaged)$/, "está dañado o incompleto. Vuelve a copiarlo o a descargarlo"],
    [/^it is encrypted$/, "necesita una contraseña. Ábrelo, guarda una copia sin ella y elige esa copia"],
    [
      /^it is of a kind that only/,
      "esta página no lee bases de datos SQLite ni fuentes WOFF2, pero la línea de comandos sí",
    ],
    [/^it is not a document, but/, "no es un documento, sino la nota que Office deja mientras hay uno abierto"],
    [/^it is encrypted, damaged or/, "no es uno de los tipos de archivo que conoce la página, o está dañado"],
    [/^it is too large$/, "tiene más de 100 MB"],
    [
      /^the browser could not open it$/,
      "el navegador no pudo abrirlo. Si está en otro ordenador o en la nube, descárgalo primero",
    ],
    [/^it is of a version of Word that is too old$/, "es de una versión de Word demasiado antigua"],
    [/^it is of a version of Excel that is too old$/, "es de una versión de Excel demasiado antigua"],
    [/too large once unpacked$/, "tiene más de 150 MB una vez descomprimido"],
    [/^it needs too much memory$/, "necesita demasiada memoria"],
    [/^it has too much text$/, "tiene demasiado texto"],
    [/^it has more than (\d+) pages$/, "tiene más de $1 páginas"],
    [/^it has more than (\d+) parts$/, "tiene más de $1 partes"],
    [/nested too deeply$|^it has too many groups/, "tiene demasiados niveles, unos dentro de otros"],
    [/DOCTYPE/, "tiene una parte que la página no lee por seguridad"],
    [/^(.*) overlaps with another part$/s, "$1 ocupa el mismo sitio que otra parte"],
    [/^(.*) has another name inside the ZIP$/s, "$1 tiene otro nombre dentro del ZIP"],
    [/^(.*) uses a compression that is not supported$/s, "$1 usa una compresión que no se puede leer"],
    [
      /^it is not a module of version 1|not supported$|that unbinary does not know$|has an unknown (encoding|entity)$/,
      "es de un tipo que la página no sabe leer",
    ],
    [/^(?!the |its |it |a )(.*) is damaged$/s, "$1 está dañado"],
    [/^(.*) is missing$/s, "le falta una parte"],
    [/damaged$/, "está dañado"],
  ],
  // The names of sections come in English from the command line.
  titles: [
    [/^Page/, "Página"],
    [/^Slide/, "Diapositiva"],
    [/^Sheet/, "Hoja"],
    [/^Table\b/, "Tabla"],
    [/^Chapter outside the main order/, "Capítulo fuera del orden principal"],
    [/^Chapter/, "Capítulo"],
    [/^Contents/, "Índice"],
    [/^Properties/, "Propiedades"],
    [/^Formats of the slide/, "Formatos de la diapositiva"],
    [/^Formats of the page/, "Formatos de la página"],
    [/^Formats/, "Formatos"],
    [/^Styles/, "Estilos"],
    [/^Normal format/, "Formato normal"],
    [/^Names/, "Nombres"],
    [/^Headers and footers/, "Encabezados y pies de página"],
    [/^Header/, "Encabezado"],
    [/^Footer/, "Pie de página"],
    [/^Footnotes/, "Notas al pie"],
    [/^Endnotes/, "Notas al final"],
    [/^Comments/, "Comentarios"],
    [/^Text boxes/, "Cuadros de texto"],
    [/^Bookmarks/, "Marcadores"],
    [/^Attachments/, "Archivos adjuntos"],
    [/^Protection/, "Protección"],
    [/^Parts/, "Partes"],
    [/^Files/, "Archivos"],
    [/^Image/, "Imagen"],
    [/^Font/, "Fuente"],
    [/^Certificate/, "Certificado"],
  ],

  about: [
    [
      "Qué lee",
      [
        "Word: .docx, .doc y .rtf. Excel: .xlsx y .xls. PowerPoint: .pptx y .ppt.",
        "Archivos PDF que tienen texto. En un PDF escaneado las páginas son imágenes: solo se ve cuáles son distintas.",
        "OpenDocument (.odt, .ods, .odp), libros EPUB y texto, como .txt y .csv.",
        "También archivos ZIP y tar, imágenes PNG y JPEG, certificados, fuentes y listas de propiedades.",
        "Los dos archivos pueden ser de tipos distintos, por ejemplo un Word y su PDF. Entonces solo se compara su texto.",
      ],
    ],
    [
      "Qué tiene el resultado y qué no",
      [
        "El texto, línea a línea, y también lo que es fácil pasar por alto: notas al pie, encabezados, comentarios, control de cambios, fórmulas, hojas ocultas y notas de diapositivas.",
        "En Word (.docx y .doc), PowerPoint y OpenDocument de texto y diapositivas, una sección llamada Formatos después del texto tiene lo que alguien dio a una parte de él, como negrita, una fuente, un color o la alineación.",
        "En los archivos .docx también ves lo que define cada estilo, y en los .xlsx los formatos de las celdas. En los archivos .xls, .ppt, .ods, RTF y EPUB no ves formatos.",
        "No muestra el aspecto de las páginas, como dónde está una imagen o los bordes de una tabla de Word.",
        "En un PDF se comparan las palabras. Si solo pasaron a otra línea o a otra página, no es un cambio.",
        "En Excel, cada fila es una línea con su número y las letras de sus columnas. Si añades o quitas filas, las de debajo y las fórmulas que las siguen no cuentan como cambios.",
        "Un texto que ahora está en otro sitio sale como movido, si tiene más de unas pocas palabras.",
      ],
    ],
    [
      "Cómo comprobar que no se sube nada",
      [
        "Corta tu conexión cuando la página ya esté cargada. Funciona igual.",
        "La página tiene una regla con la que el navegador bloquea cualquier conexión, también para su propio código: connect-src 'none' en sus primeras líneas.",
        "No tiene cookies, ni contadores de visitas, ni anuncios, y el código es abierto. Solo recuerda el idioma que eliges, en tu navegador.",
        "GitHub aloja la página, así que sabe que alguien la abrió, como con cualquier página. No recibe tus archivos ni sus nombres.",
      ],
    ],
    [
      "Para archivos en git",
      [
        "La línea de comandos de unbinary muestra lo mismo en git diff, y además lee bases de datos SQLite. También es gratis: mira el enlace a GitHub de abajo.",
      ],
    ],
  ],
  foot: "Gratis y de código abierto, con la licencia MIT.",
};
