import { primaryGrade } from "./curriculum-api";

/** Catálogo de proyectos listos (spec 0028). Los nombres son los oficiales de `pda_primaria.json`. */
export type Campo = "lenguajes" | "saberes" | "etica" | "humano";

export interface ProjectContent {
  campo: Campo;
  numero: number;
  nombre: string;
  /** El principio del nombre oficial, si completo es demasiado largo para el mensaje. */
  corto?: string;
}

export interface Project {
  id: string;
  grado: number;
  titulo: string;
  producto: string;
  situacion: string;
  /** El primero es el principal: de su campo sale la metodología. */
  contenidos: ProjectContent[];
}

export const PROJECTS: Project[] = [
  {
    id: "el-puesto-de-aguas-frescas",
    grado: 3,
    titulo: "El puesto de aguas frescas",
    producto: "Puesto en el recreo y recetario",
    situacion: "El grupo quiere ofrecer agua de fruta en el recreo a otro grupo. Hay jarras de 2 litros y vasos de ¼ de litro. ¿Cuántas jarras hay que preparar para que alcance, y cómo la hacemos con poca azúcar?",
    contenidos: [
      { campo: "saberes", numero: 16, nombre: "Medición de longitud, masa y capacidad." },
      { campo: "saberes", numero: 13, nombre: "Multiplicación y división, su relación como operaciones inversas." },
      { campo: "saberes", numero: 3, nombre: "Alimentación saludable, con base en el Plato del Bien Comer, así como prácticas culturales y la toma de decisiones encaminadas a favorecer la salud y el medio ambiente y la economía familiar.", corto: "Alimentación saludable" },
      { campo: "lenguajes", numero: 8, nombre: "Comprensión y producción de textos instructivos para realizar actividades escolares y participar en diversos juegos.", corto: "Comprensión y producción de textos instructivos" },
    ],
  },
  {
    id: "el-mapa-de-los-que-caminan-a-la-escuela",
    grado: 3,
    titulo: "El mapa de los que caminan a la escuela",
    producto: "Mapa con rutas seguras",
    situacion: "Varios estudiantes llegan caminando y cruzan calles distintas. ¿Por dónde conviene caminar y qué cruces hay que evitar?",
    contenidos: [
      { campo: "etica", numero: 5, nombre: "Acciones de prevención ante peligros o amenazas de fenómenos naturales y acciones humanas y la importancia de actuar y participar en la escuela, barrio, pueblo, comunidad, entidad y país; promover la cultura de prevención, autoprotección, empatía y solidaridad con las personas afectadas y el entorno socioambiental.", corto: "Acciones de prevención ante peligros" },
      { campo: "etica", numero: 1, nombre: "Representaciones cartográficas de la localidad y/o comunidad; su ubicación dentro de la entidad y del país, con relación al conocimiento, función y cuidados de los ecosistemas como sustento de la vida.", corto: "Representaciones cartográficas de la localidad" },
      { campo: "lenguajes", numero: 16, nombre: "Uso de croquis y mapas para describir trayectos o localizar lugares." },
      { campo: "saberes", numero: 19, nombre: "Organización e interpretación de datos." },
    ],
  },
  {
    id: "se-arregla-no-se-tira",
    grado: 3,
    titulo: "Se arregla, no se tira",
    producto: "Taller de reparación con otro grupo",
    situacion: "En una semana se tiran en el salón lápices cortos, cuadernos a medias y mochilas con el cierre roto. ¿Qué se puede arreglar o volver a usar antes de tirarlo?",
    contenidos: [
      { campo: "saberes", numero: 6, nombre: "Impacto de las actividades humanas en la naturaleza y en la salud." },
      { campo: "saberes", numero: 7, nombre: "Propiedades de los materiales: masa y longitud; relación entre estados físicos y la temperatura.", corto: "Propiedades de los materiales" },
      { campo: "etica", numero: 4, nombre: "Cuidado de los ecosistemas para su regeneración, preservación responsable y sustentable.", corto: "Cuidado de los ecosistemas" },
      { campo: "lenguajes", numero: 8, nombre: "Comprensión y producción de textos instructivos para realizar actividades escolares y participar en diversos juegos.", corto: "Comprensión y producción de textos instructivos" },
    ],
  },
  {
    id: "lo-que-cuentan-las-abuelas",
    grado: 3,
    titulo: "Lo que cuentan las abuelas",
    producto: "Libro de relatos del pasado",
    situacion: "Cada familia guarda historias de cómo era el lugar hace 40 o 50 años, y casi ninguna está escrita. ¿Qué cambió y qué sigue igual?",
    contenidos: [
      { campo: "lenguajes", numero: 1, nombre: "Narración de sucesos del pasado y del presente." },
      { campo: "lenguajes", numero: 14, nombre: "Entrevistas con personas de la comunidad para conocer diversos temas." },
      { campo: "etica", numero: 11, nombre: "Experiencias de organización comunitaria del pasado y del presente, y las acciones de colaboración, reciprocidad, cuidado mutuo y trabajo por el bienestar de la escuela, barrio, comunidad, pueblo y colectivo social, para configurar ambientes seguros e igualitarios, con equidad y justicia.", corto: "Experiencias de organización comunitaria del pasado y del presente" },
      { campo: "humano", numero: 11, nombre: "Sentido de pertenencia, identidad personal y social." },
    ],
  },
  {
    id: "el-jardin-de-los-polinizadores",
    grado: 3,
    titulo: "El jardín de los polinizadores",
    producto: "Macetas y bitácora de visitas",
    situacion: "En el patio se ven pocas abejas y mariposas. ¿Qué plantas las atraen y cuántas visitas reciben nuestras macetas en una semana?",
    contenidos: [
      { campo: "saberes", numero: 4, nombre: "Interacciones entre plantas, animales y el entorno natural: nutrición y locomoción." },
      { campo: "saberes", numero: 5, nombre: "Relaciones entre los factores físicos y biológicos que conforman los ecosistemas y favorecen la preservación de la vida.", corto: "Relaciones entre los factores físicos y biológicos que conforman los ecosistemas" },
      { campo: "etica", numero: 2, nombre: "Valoración de los ecosistemas: características del territorio como espacio de vida y las interacciones de la comunidad con los ecosistemas, para su preservación responsable y sustentable.", corto: "Valoración de los ecosistemas" },
      { campo: "lenguajes", numero: 6, nombre: "Comprensión y producción de textos discontinuos para organizar actividades y ordenar información.", corto: "Comprensión y producción de textos discontinuos" },
    ],
  },
  {
    id: "juegos-de-patio-para-todos",
    grado: 3,
    titulo: "Juegos de patio para todos",
    producto: "Feria con reglas adaptadas",
    situacion: "En el recreo siempre juegan los mismos y hay quien se queda fuera. ¿Qué cambiamos en las reglas, el espacio o el material para que jueguen todos?",
    contenidos: [
      { campo: "humano", numero: 16, nombre: "Interacción motriz." },
      { campo: "humano", numero: 15, nombre: "Pensamiento lúdico, estratégico y creativo." },
      { campo: "humano", numero: 3, nombre: "Entendimiento mutuo en la escuela." },
      { campo: "lenguajes", numero: 8, nombre: "Comprensión y producción de textos instructivos para realizar actividades escolares y participar en diversos juegos.", corto: "Comprensión y producción de textos instructivos" },
    ],
  },
  {
    id: "letreros-para-que-nadie-se-pierda",
    grado: 1,
    titulo: "Letreros para que nadie se pierda",
    producto: "Letreros puestos en la escuela",
    situacion: "Quien llega por primera vez no sabe dónde están el baño, la dirección o la biblioteca. ¿Qué letreros faltan y cómo los hacemos para que se entiendan sin preguntar?",
    contenidos: [
      { campo: "lenguajes", numero: 10, nombre: "Producción e interpretación de avisos, carteles, anuncios publicitarios y letreros en la vida cotidiana.", corto: "Producción e interpretación de avisos, carteles, anuncios publicitarios y letreros" },
      { campo: "lenguajes", numero: 1, nombre: "Escritura de nombres en la lengua materna." },
      { campo: "humano", numero: 1, nombre: "La comunidad como el espacio en el que se vive y se encuentra la escuela." },
    ],
  },
  {
    id: "la-tiendita-de-1-o",
    grado: 1,
    titulo: "La tiendita de 1.º",
    producto: "Tienda con precios hasta 100",
    situacion: "El grupo abre una tiendita de envases vacíos con precios enteros y monedas de papel de 1, 2, 5 y 10 pesos. ¿Cuánto pago y cuánto me regresan?",
    contenidos: [
      { campo: "saberes", numero: 10, nombre: "Construcción de la noción de suma y resta, y su relación como operaciones inversas." },
      { campo: "saberes", numero: 9, nombre: "Estudio de los números." },
      { campo: "lenguajes", numero: 10, nombre: "Producción e interpretación de avisos, carteles, anuncios publicitarios y letreros en la vida cotidiana.", corto: "Producción e interpretación de avisos, carteles, anuncios publicitarios y letreros" },
      { campo: "saberes", numero: 2, nombre: "Beneficios del consumo de alimentos saludables, de agua simple potable, y de la práctica de actividad física.", corto: "Beneficios del consumo de alimentos saludables" },
    ],
  },
  {
    id: "quien-vive-en-nuestro-patio",
    grado: 1,
    titulo: "¿Quién vive en nuestro patio?",
    producto: "Álbum de plantas y animales",
    situacion: "En el patio hay plantas, hormigas, pájaros y otros seres vivos que casi nadie mira. ¿Quiénes son, cuántos vemos y qué necesitan?",
    contenidos: [
      { campo: "saberes", numero: 3, nombre: "Características del entorno natural y sociocultural." },
      { campo: "saberes", numero: 16, nombre: "Organización e interpretación de datos." },
      { campo: "etica", numero: 2, nombre: "Respeto, cuidado y empatía hacia la naturaleza, como parte de un todo interdependiente.", corto: "Respeto, cuidado y empatía hacia la naturaleza" },
      { campo: "lenguajes", numero: 5, nombre: "Descripción de objetos, lugares y seres vivos." },
    ],
  },
  {
    id: "mi-nombre-tiene-historia",
    grado: 1,
    titulo: "Mi nombre tiene historia",
    producto: "Libro de los nombres del grupo",
    situacion: "Cada nombre lo eligió alguien por una razón. ¿Quién escogió el mío, qué significa y cómo se escribe?",
    contenidos: [
      { campo: "lenguajes", numero: 1, nombre: "Escritura de nombres en la lengua materna." },
      { campo: "lenguajes", numero: 3, nombre: "Narración de actividades y eventos relevantes que tengan lugar en la familia, la escuela o el resto de la comunidad.", corto: "Narración de actividades y eventos relevantes" },
      { campo: "etica", numero: 10, nombre: "Historia personal y familiar, diversidad de familias y el derecho a pertenecer a una." },
      { campo: "humano", numero: 4, nombre: "Historia personal y familiar." },
    ],
  },
  {
    id: "reciclamos-ritmos",
    grado: 1,
    titulo: "Reciclamos ritmos",
    producto: "Banda con instrumentos hechos a mano",
    situacion: "En casa se tiran botellas, latas y cajas. ¿Qué suena fuerte, qué suena suave y cómo tocamos juntos una canción?",
    contenidos: [
      { campo: "lenguajes", numero: 23, nombre: "Experimentación con elementos sonoros en composiciones literarias." },
      { campo: "lenguajes", numero: 22, nombre: "Apreciación de canciones, rondas infantiles, arrullos y cuentos." },
      { campo: "saberes", numero: 7, nombre: "Características del sonido y la luz." },
      { campo: "etica", numero: 3, nombre: "Impacto de las actividades humanas en la naturaleza y sustentabilidad: actividades humanas que afectan a la naturaleza, y la necesidad de establecer compromisos que contribuyan a la preservación, prevención y disminución del impacto socioambiental.", corto: "Impacto de las actividades humanas en la naturaleza y sustentabilidad" },
    ],
  },
  {
    id: "asi-me-cuido-asi-te-cuido",
    grado: 1,
    titulo: "Así me cuido, así te cuido",
    producto: "Acuerdos ilustrados del salón",
    situacion: "En el salón hay golpes al correr, manos sin lavar y días en que alguien está triste. ¿Qué acuerdos nos ayudan a cuidarnos y cómo los recordamos?",
    contenidos: [
      { campo: "humano", numero: 14, nombre: "Acciones individuales que repercuten en la conservación y mejora de la salud." },
      { campo: "humano", numero: 20, nombre: "Los afectos y su influencia en el bienestar." },
      { campo: "etica", numero: 12, nombre: "Democracia como forma de vida: construcción participativa de normas, reglas y acuerdos para alcanzar metas colectivas y contribuir a una convivencia pacífica en nuestra casa, el aula, la escuela y la comunidad, así como las consecuencias de no respetar acuerdos, reglas y normas escolares y comunitarias.", corto: "Democracia como forma de vida" },
      { campo: "lenguajes", numero: 7, nombre: "Uso del dibujo y/o la escritura para recordar actividades y acuerdos escolares." },
    ],
  },
];

const CAMPO_CORTO: Record<Campo, string> = { lenguajes: "Lenguajes", saberes: "Saberes", etica: "Ética", humano: "Humano" };

export const campoLabel = (project: Project): string =>
  [...new Set(project.contenidos.map((c) => CAMPO_CORTO[c.campo]))].join(" · ");

/** Los proyectos del grado escrito en el grupo; vacío si ese grado todavía no tiene. */
export function projectsFor(grade: string, school = ""): Project[] {
  const number = primaryGrade(grade, school);
  return PROJECTS.filter((p) => p.grado === number);
}

/** Lo que se le escribe a Luna; no lleva nombres de estudiantes. */
export function projectMessage(project: Project): string {
  const contents = project.contenidos.map((c) => (c.corto ?? c.nombre).replace(/\.$/, "")).join("; ");
  return `Haz la planeación del proyecto «${project.titulo}» para mi grupo, en 5 sesiones de 50 minutos.\nProducto: ${project.producto}.\nContenidos: ${contents}.\nSituación: ${project.situacion}`;
}

export const OWN_PROJECT_MESSAGE = "Haz la planeación de un proyecto con lo que vive mi grupo. Lo que pasa es que ";
