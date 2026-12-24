/**
 * Parser 100 % local en el navegador para listas de alumnos (.csv, .txt o texto pegado).
 *
 * - Nunca sube archivos ni envía datos sensibles (CURP, teléfono, correo, domicilio) al servidor.
 * - Extrae únicamente los nombres de alumnos, limpia numeración/viñetas y encabezados comunes.
 * - Respeta el límite de 60 alumnos por grupo (spec 0018, decisión 10).
 */

export const MAX_ROSTER_STUDENTS = 60;
export const MAX_STUDENT_NAME_LENGTH = 120;

export interface ParsedRosterResult {
  names: string[];
  totalDetected: number;
  truncated: number;
  skippedHeaders: number;
  droppedExtraColumns: boolean;
  /** Hay otras columnas que podrían ser parte del nombre: se le pregunta a la docente. */
  splitName?: boolean;
}

const CURP_RE = /^[A-Z]{4}\d{6}(?:[HMX][A-Z]{5}[A-Z0-9]\d|[A-Z0-9]{8})$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^(?:\+?\d[\d\s\-()]{6,}\d)$/;
const INLINE_CURP_RE =
  /(?:\bcurp\s*[:.-]?\s*)?\b[A-Z]{4}\d{6}(?:[HMX][A-Z]{5}[A-Z0-9]\d|[A-Z0-9]{8})\b/gi;
const INLINE_EMAIL_RE =
  /(?:\b(?:correo(?:\s+electr[óo]nico)?|e-?mail)\s*[:.-]?\s*)?\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const INLINE_PHONE_CANDIDATE_RE =
  /(?:\b(?:tel(?:[ée]fono)?|cel(?:ular)?|m[óo]vil|whatsapp)\s*[:.-]?\s*)?(?:\+\s*)?(?:\(\s*)?\d[\d\s().-]{5,}\d(?:\s*\))?(?![\p{L}\d])/giu;
const PURE_NUMBER_RE = /^#?\d+(?:[.)\-:])?$/;
const GRADE_OR_SEX_RE = /^(?:[1-6](?:\.?(?:o|º|°))?\s*[A-F]?|[MFH]|MUJER|HOMBRE|NIÑA|NIÑO|FEMENINO|MASCULINO)$/i;

const STANDALONE_HEADER_RE =
  /^(?:no\.?|n[úu]m\.?|#|n[úu]mero|lista|nombre(?:\s+completo|\s+del\s+alumno|\s+del\s+estudiante|\(s\))?|alumn[oa]s?|estudiantes?|apellidos?(?:\s+y\s+nombres?)?|lista\s+de\s+alumn[oa]s?|grupo|curp|tel[ée]fono|correo|email|e-mail|sexo|g[ée]nero|edad|observaciones)$/i;

const NAME_HEADER_RE =
  /^(?:nombre(?:\s+completo|\s+del\s+alumno|\s+del\s+estudiante|\(s\))?|alumn[oa]s?|estudiantes?|apellidos?\s+y\s+nombre(?:\(s\))?|nombre\s+y\s+apellidos?)$/i;
/** «Nombre del alumno(a)», «Apellido paterno, materno y nombre»: encabezado aunque no sea uno de los exactos. */
const NAME_LIKE_HEADER_RE = /^(?:nombres?|alumn[oa]s?|estudiantes?|apellidos?|paterno|primer\s+apellido)(?![\p{L}])/iu;
const FIRST_NAME_HEADER_RE = /^(?:nombre(?:\(s\))?|nombres?)$/i;
const SURNAME_HEADER_RE = /^(?:apellidos?|apellido\s+paterno|primer\s+apellido|paterno)$/i;
const SECOND_SURNAME_HEADER_RE = /^(?:apellido\s+materno|segundo\s+apellido|materno)$/i;
const SENSITIVE_OR_META_HEADER_RE =
  /^(?:no\.?|n[úu]m\.?|#|n[úu]mero|lista|curp|rfc|tel[ée]fono|tel\.?|cel\.?|celular|m[óo]vil|whatsapp|correo(?:\s+electr[óo]nico)?|email|e-mail|domicilio|direcci[óo]n|tutor|madre|padre|sexo|g[ée]nero|edad|fecha(?:\s+de\s+nacimiento)?|grado|grupo|turno|promedio|calificaci[óo]n|observaciones|notas|usaer|bap)$/i;

function stripControlChars(value: string): string {
  // Remove NUL, lone surrogates, and ASCII control chars except space.
  return value.replace(/[\u0000-\u001F\u007F\uD800-\uDFFF]/g, " ");
}

function stripInlineSensitiveData(value: string): string {
  let text = value.replace(INLINE_CURP_RE, " ").replace(INLINE_EMAIL_RE, " ");
  text = text.replace(INLINE_PHONE_CANDIDATE_RE, (match) => {
    const digits = match.match(/\d/g)?.length ?? 0;
    return digits >= 7 ? " " : match;
  });
  // Clean empty or dangling brackets/parentheses left behind after stripping inline sensitive tokens.
  text = text.replace(/\(\s*\)|\[\s*\]/g, " ");
  if (text !== value) {
    text = text.replace(/[(\[]\s*$/g, " ");
  }
  return text;
}

function cleanNameToken(raw: string): string {
  let text = stripControlChars(raw).trim();
  // Strip outer quotes if left over.
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  // Strip leading list numbering / bullets: "1.", "02)", "3.-", "4 -", "#5", "•", "-", "*", "—".
  text = text
    .replace(/^(?:#?\d{1,3}\s*(?:[.)\-:]+|\.-)\s*)+/, "")
    .replace(/^(?:[•●◦▪▸►\-–—*]+\s*)+/, "");
  // Strip inline sensitive data (CURP, email, phone) that may appear on the same line (e.g. PDF copy-paste).
  text = stripInlineSensitiveData(text)
    .replace(/^[\s\-–—|,;:·]+/, "")
    .replace(/[\s\-–—|,;:·]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, MAX_STUDENT_NAME_LENGTH).trim();
}

function looksNonNameValue(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  if (PURE_NUMBER_RE.test(v)) return true;
  if (CURP_RE.test(v)) return true;
  if (EMAIL_RE.test(v)) return true;
  if (PHONE_RE.test(v)) return true;
  if (GRADE_OR_SEX_RE.test(v)) return true;
  // Require at least 2 Unicode letters so punctuation/codes aren't treated as names.
  const letters = v.match(/\p{L}/gu);
  return !letters || letters.length < 2;
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(lines: string[]): "\t" | ";" | "," | null {
  const sample = lines.slice(0, 12);
  for (const delim of ["\t", ";"] as const) {
    const multiCount = sample.filter((l) => parseDelimitedLine(l, delim).length >= 2).length;
    if (multiCount > 0 && multiCount >= Math.ceil(sample.length / 2)) {
      return delim;
    }
  }
  // For commas, be careful: "Acosta Ruiz, Mateo" has 1 comma per line and is a single name!
  // Only treat comma as a multi-column CSV delimiter if:
  // - lines have >= 3 columns, OR
  // - first line looks like a CSV header, OR
  // - second column looks like sensitive/non-name data (CURP, phone, email, sex, grade), OR
  // - first column looks like a list number ("1, Mateo Cruz").
  const parsed = sample.map((l) => parseDelimitedLine(l, ","));
  const twoPlus = parsed.filter((cols) => cols.length >= 2);
  if (twoPlus.length === 0 || twoPlus.length < Math.ceil(sample.length / 2)) {
    return null;
  }
  const hasThreePlus = twoPlus.some((cols) => cols.length >= 3);
  if (hasThreePlus) return ",";
  const firstRow = parsed[0] ?? [];
  // Un título solo («Alumnos») no dice que las comas de «Apellidos, Nombre» separen columnas.
  const firstIsHeader = firstRow.length >= 2 && firstRow.some(
    (c) =>
      NAME_HEADER_RE.test(c) ||
      SURNAME_HEADER_RE.test(c) ||
      SENSITIVE_OR_META_HEADER_RE.test(c),
  );
  if (firstIsHeader) return ",";
  const firstColIsIndex = twoPlus.every((cols) => PURE_NUMBER_RE.test(cols[0] ?? ""));
  if (firstColIsIndex) return ",";
  const secondColIsNonName = twoPlus.some((cols) => looksNonNameValue(cols[1] ?? ""));
  if (secondColIsNonName) return ",";
  return null;
}

interface ColumnPlan {
  headerRow: boolean;
  nameCols: number[];
  droppedExtra: boolean;
  split?: boolean;
}

/**
 * «Pech | Uc | Lucía»: columnas que parecen un solo nombre partido. Podrían ser del alumno y de su tutora,
 * así que nunca se unen solas: se proponen y decide la docente.
 */
function splitNameColumns(best: number, rows: string[][], maxCols: number, header: string[]): number[] | null {
  const cells = (col: number) => rows.map((r) => (r[col] ?? "").trim()).filter(Boolean);
  const short = cells(best).filter((cell) => cell.split(/\s+/).length < 3).length;
  if (short * 2 <= cells(best).length) return null;
  const isName = (col: number) => {
    if (SENSITIVE_OR_META_HEADER_RE.test(header[col] ?? "")) return false;
    const own = cells(col);
    return own.length * 2 > rows.length && own.every((cell) => !looksNonNameValue(cell) && !SENSITIVE_OR_META_HEADER_RE.test(cell));
  };
  let from = best;
  let to = best;
  while (from > 0 && isName(from - 1)) from--;
  while (to < maxCols - 1 && isName(to + 1)) to++;
  return to > from ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : null;
}

function planColumns(rows: string[][], joinColumns: boolean): ColumnPlan {
  const first = rows[0] ?? [];
  const headerMatches = first.filter(
    (c) =>
      NAME_HEADER_RE.test(c) ||
      FIRST_NAME_HEADER_RE.test(c) ||
      SURNAME_HEADER_RE.test(c) ||
      SECOND_SURNAME_HEADER_RE.test(c) ||
      SENSITIVE_OR_META_HEADER_RE.test(c),
  ).length;

  const isHeader =
    first.length >= 2 &&
    headerMatches >= Math.max(1, Math.ceil(first.length / 2)) &&
    // «Pech Uc Lucía | USAER» es un alumno, no un encabezado.
    (headerMatches === first.filter(Boolean).length ||
      first.some((c) => NAME_LIKE_HEADER_RE.test(c)));

  if (isHeader) {
    const surname1 = first.findIndex((c) => SURNAME_HEADER_RE.test(c));
    const surname2 = first.findIndex((c) => SECOND_SURNAME_HEADER_RE.test(c));
    const given = first.findIndex(
      (c, idx) => idx !== surname1 && idx !== surname2 && FIRST_NAME_HEADER_RE.test(c),
    );
    if (surname1 !== -1 && given !== -1) {
      const cols = [surname1, ...(surname2 !== -1 ? [surname2] : []), given];
      return {
        headerRow: true,
        nameCols: cols,
        droppedExtra: first.length > cols.length,
      };
    }
    const fullNameIdx = first.findIndex((c) => NAME_HEADER_RE.test(c));
    if (fullNameIdx !== -1) {
      return {
        headerRow: true,
        nameCols: [fullNameIdx],
        droppedExtra: first.length > 1,
      };
    }
  }

  // No recognizable header: pick the column with the strongest name signal across data rows.
  const dataRows = isHeader ? rows.slice(1) : rows;
  const maxCols = Math.max(...dataRows.map((r) => r.length), 0);
  let bestCol = 0;
  let bestScore = -1;
  for (let col = 0; col < maxCols; col++) {
    let score = 0;
    for (const row of dataRows.slice(0, 20)) {
      const raw = row[col] ?? "";
      if (!raw) continue;
      if (looksNonNameValue(raw)) {
        score -= 2;
      } else {
        score += 3;
        if (/\s/.test(raw.trim())) score += 2; // Multi-word names score higher.
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCol = col;
    }
  }
  const split = splitNameColumns(bestCol, dataRows.slice(0, 20), maxCols, isHeader ? first : []);
  const nameCols = joinColumns && split ? split : [bestCol];
  return {
    headerRow: isHeader,
    nameCols,
    droppedExtra: maxCols > nameCols.length,
    split: split !== null,
  };
}

export function parseStudentRosterText(
  raw: string,
  options?: { maxStudents?: number; joinColumns?: boolean },
): ParsedRosterResult {
  const maxStudents = options?.maxStudents ?? MAX_ROSTER_STUDENTS;
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rawLines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (rawLines.length === 0) {
    return {
      names: [],
      totalDetected: 0,
      truncated: 0,
      skippedHeaders: 0,
      droppedExtraColumns: false,
    };
  }

  const delimiter = detectDelimiter(rawLines);
  const detected: string[] = [];
  let skippedHeaders = 0;
  let droppedExtraColumns = false;
  let splitName = false;

  if (delimiter) {
    const rows = rawLines.map((line) => parseDelimitedLine(line, delimiter));
    const plan = planColumns(rows, options?.joinColumns ?? false);
    splitName = plan.split ?? false;
    droppedExtraColumns = plan.droppedExtra;
    const startIdx = plan.headerRow ? 1 : 0;
    if (plan.headerRow) skippedHeaders += 1;

    for (let i = startIdx; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.length > plan.nameCols.length) {
        const extraHasData = row.some(
          (cell, idx) => !plan.nameCols.includes(idx) && cell.trim().length > 0,
        );
        if (extraHasData) droppedExtraColumns = true;
      }
      const joined = plan.nameCols
        .map((idx) => cleanNameToken(row[idx] ?? ""))
        .filter(Boolean)
        .join(" ");
      const cleaned = cleanNameToken(joined);
      if (!cleaned) continue;
      if (STANDALONE_HEADER_RE.test(cleaned)) {
        skippedHeaders += 1;
        continue;
      }
      if (looksNonNameValue(cleaned)) continue;
      detected.push(cleaned);
    }
  } else {
    for (const line of rawLines) {
      const cleaned = cleanNameToken(line);
      if (!cleaned) continue;
      if (STANDALONE_HEADER_RE.test(cleaned)) {
        skippedHeaders += 1;
        continue;
      }
      if (looksNonNameValue(cleaned)) continue;
      detected.push(cleaned);
    }
  }

  const limited = detected.slice(0, maxStudents);
  return {
    names: limited,
    totalDetected: detected.length,
    truncated: Math.max(0, detected.length - limited.length),
    skippedHeaders,
    droppedExtraColumns,
    splitName,
  };
}
