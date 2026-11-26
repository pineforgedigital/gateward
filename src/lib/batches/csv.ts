export const MAX_BULK_RECIPIENTS_HARD_CAP = 50;

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_CHAR_REGEX = /[\r\n\u0000-\u001F\u007F]/;

export interface ParsedCsvRecipient {
  readonly rowNumber: number;
  readonly email: string;
  readonly name: string;
  readonly note: string;
  readonly pin: string;
}

export interface CsvRowError {
  readonly rowNumber: number;
  readonly email: string;
  readonly message: string;
}

export interface CsvParseResult {
  readonly validRows: readonly ParsedCsvRecipient[];
  readonly rowErrors: readonly CsvRowError[];
  readonly duplicateCount: number;
  readonly truncatedCount: number;
}

function parseRfc4180Rows(input: string): string[][] {
  const cleaned = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((c) => c.trim().length > 0));
}

function normalizeHeaderName(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function resolveColumnMap(firstRow: string[]): {
  hasHeader: boolean;
  emailIdx: number;
  nameIdx: number;
  noteIdx: number;
  pinIdx: number;
} {
  const normalized = firstRow.map(normalizeHeaderName);
  const emailNames = new Set(["email", "emailaddress", "recipient", "recipientemail", "to"]);
  const nameNames = new Set(["name", "client", "clientname", "label", "recipientname"]);
  const noteNames = new Set(["note", "message", "secret", "memo"]);
  const pinNames = new Set(["pin", "passcode", "code"]);

  const matchedEmail = normalized.findIndex((h) => emailNames.has(h));
  if (matchedEmail !== -1) {
    return {
      hasHeader: true,
      emailIdx: matchedEmail,
      nameIdx: normalized.findIndex((h) => nameNames.has(h)),
      noteIdx: normalized.findIndex((h) => noteNames.has(h)),
      pinIdx: normalized.findIndex((h) => pinNames.has(h)),
    };
  }

  // Headerless mode: assume [email, name?, note?, pin?]
  return {
    hasHeader: false,
    emailIdx: 0,
    nameIdx: firstRow.length > 1 ? 1 : -1,
    noteIdx: firstRow.length > 2 ? 2 : -1,
    pinIdx: firstRow.length > 3 ? 3 : -1,
  };
}

/**
 * Pure client-side RFC-4180 CSV parser for Bulk Client Dispatch.
 * Never uploads raw CSV files to the server; validates emails, deduplicates case-insensitively,
 * checks optional PIN lengths, and caps accepted recipients at `maxRecipients`.
 */
export function parseRecipientCsv(
  rawCsv: string,
  maxRecipients: number = MAX_BULK_RECIPIENTS_HARD_CAP,
): CsvParseResult {
  const boundedCap = Math.max(
    1,
    Math.min(MAX_BULK_RECIPIENTS_HARD_CAP, Math.floor(maxRecipients)),
  );
  const rawRows = parseRfc4180Rows(rawCsv);
  if (rawRows.length === 0) {
    return {
      validRows: [],
      rowErrors: [],
      duplicateCount: 0,
      truncatedCount: 0,
    };
  }

  const colMap = resolveColumnMap(rawRows[0]!);
  const startIdx = colMap.hasHeader ? 1 : 0;

  const validRows: ParsedCsvRecipient[] = [];
  const rowErrors: CsvRowError[] = [];
  const seenEmails = new Set<string>();
  let duplicateCount = 0;
  let truncatedCount = 0;

  for (let i = startIdx; i < rawRows.length; i++) {
    const cells = rawRows[i]!;
    const rowNumber = i + 1;
    const rawEmail = (cells[colMap.emailIdx] ?? "").trim();
    const email = rawEmail.toLowerCase();
    const name =
      colMap.nameIdx >= 0 ? (cells[colMap.nameIdx] ?? "").trim() : "";
    const note =
      colMap.noteIdx >= 0 ? (cells[colMap.noteIdx] ?? "").trim() : "";
    const pin = colMap.pinIdx >= 0 ? (cells[colMap.pinIdx] ?? "").trim() : "";

    if (!email) {
      rowErrors.push({
        rowNumber,
        email: rawEmail,
        message: "Missing recipient email address.",
      });
      continue;
    }

    if (
      CONTROL_CHAR_REGEX.test(rawEmail) ||
      email.length > 320 ||
      !EMAIL_FORMAT_REGEX.test(email)
    ) {
      rowErrors.push({
        rowNumber,
        email: rawEmail.slice(0, 80),
        message: "Invalid recipient email format.",
      });
      continue;
    }

    if (seenEmails.has(email)) {
      duplicateCount += 1;
      rowErrors.push({
        rowNumber,
        email,
        message: "Duplicate recipient email skipped.",
      });
      continue;
    }

    if (pin.length > 0 && (pin.length < 6 || pin.length > 64)) {
      rowErrors.push({
        rowNumber,
        email,
        message: "Optional PIN must be 6 to 64 characters.",
      });
      continue;
    }

    if (name.length > 120) {
      rowErrors.push({
        rowNumber,
        email,
        message: "Client name / label must be 120 characters or fewer.",
      });
      continue;
    }

    if (note.length > 500) {
      rowErrors.push({
        rowNumber,
        email,
        message: "Personal note must be 500 characters or fewer.",
      });
      continue;
    }

    seenEmails.add(email);

    if (validRows.length >= boundedCap) {
      truncatedCount += 1;
      continue;
    }

    validRows.push({
      rowNumber,
      email,
      name,
      note,
      pin,
    });
  }

  return {
    validRows,
    rowErrors,
    duplicateCount,
    truncatedCount,
  };
}
