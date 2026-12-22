const ExcelJS = require("exceljs");

function valueOf(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return value;
  if (Array.isArray(value.richText)) return value.richText.map(x => x.text || "").join("");
  if (value.text !== undefined) return value.text;
  if (value.hyperlink) return value.hyperlink;
  if (value.result !== undefined) return valueOf(value.result);
  if (value.formula) return { formula: value.formula };
  return String(value);
}

function parseImportDate(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  // Excel stores dates as day serials when a cell is not date-formatted.
  if (typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 2958465) {
    const serialDate = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return Number.isNaN(serialDate.getTime()) ? null : serialDate;
  }

  const input = String(value).trim();
  const datePart = input.split("T")[0].trim();
  let year, month, day;

  const monthNames = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
  };

  let parts;

  if (datePart.includes("-") && datePart.split("-")[0].length === 4) {
    parts = datePart.split("-");
    if (parts.length !== 3 || !parts.every(x => x.split("").every(c => c >= "0" && c <= "9"))) return null;
    year = Number(parts[0]);
    month = Number(parts[1]);
    day = Number(parts[2]);
  } else if (
    datePart.includes(".") ||
    (datePart.includes("-") && datePart.split("-").length === 3 &&
      datePart.split("-")[1].split("").every(c => c >= "0" && c <= "9"))
  ) {
    parts = datePart.replaceAll(".", "-").split("-");
    if (parts.length !== 3 || !parts.every(x => x.split("").every(c => c >= "0" && c <= "9"))) return null;
    day = Number(parts[0]);
    month = Number(parts[1]);
    year = Number(parts[2]);
  } else if (datePart.includes("-")) {
    parts = datePart.split("-");
    if (parts.length !== 3) return null;

    day = Number(parts[0]);
    month = monthNames[parts[1].toLowerCase()];

    const yearText = parts[2];
    if (!yearText.split("").every(c => c >= "0" && c <= "9")) return null;

    year = Number(yearText);
    if (yearText.length === 2) year += year <= 69 ? 2000 : 1900;
    if (yearText.length !== 2 && yearText.length !== 4) return null;
  } else {
    return null;
  }

  if (![year, month, day].every(Number.isInteger)) return null;

  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;

  return date;
}

function columnNumber(letters) {
  return letters.split("").reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
}

function parseRange(range) {
  const [a, b] = range.split(":");
  const decode = cell => {
    const match = cell.match(/^([A-Z]+)(\d+)$/);
    return { col: columnNumber(match[1]), row: Number(match[2]) };
  };
  return { start: decode(a), end: decode(b) };
}

function findHeaderRow(ws) {
  for (let r = 1; r <= Math.min(ws.rowCount, 20); r++) {
    const vals = ws.getRow(r).values.slice(1).map(valueOf);
    const filled = vals.filter(v => v != null && String(v).trim() !== "");
    const textCount = filled.filter(v => typeof v === "string").length;
    if (filled.length >= 3 && textCount / filled.length >= 0.6) return r;
  }
  return null;
}

function uniqueHeaders(values) {
  const seen = new Map();
  return values.map((v, i) => {
    const base = String(v ?? "").trim() || `Column ${i + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

async function parseWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheets = [];
  const preview = [];
  const issues = [];
  let totalRows = 0;

  for (const ws of workbook.worksheets) {
    if (ws.rowCount > 10000 || ws.columnCount > 200) {
      throw new Error(`Worksheet "${ws.name}" exceeds inspection limits.`);
    }

    const headerRow = findHeaderRow(ws);
    if (!headerRow) {
      issues.push({ type: "warning", sheet: ws.name, message: "No clear header row found." });
      sheets.push({
        name: ws.name, rowCount: ws.rowCount, columnCount: ws.columnCount,
        headerRow: null, headers: [], mergedRanges: ws.model.merges || [], dataRows: 0
      });
      continue;
    }

    const headers = uniqueHeaders(
      Array.from({ length: ws.columnCount }, (_, i) =>
        valueOf(ws.getRow(headerRow).getCell(i + 1).value)
      )
    );

    const merges = (ws.model.merges || []).map(parseRange);
    const groups = new Map();
    let dataRows = 0;

    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const rawValues = [];
      const rawFields = {};
      const values = {};
      let hasData = false;

      for (let c = 1; c <= ws.columnCount; c++) {
        const merge = merges.find(m =>
          c >= m.start.col && c <= m.end.col &&
          r >= m.start.row && r <= m.end.row &&
          (m.start.row !== m.end.row || m.start.col !== m.end.col)
        );

        const isMergedChild = Boolean(merge && (r > merge.start.row || c > merge.start.col));
        const raw = isMergedChild
          ? null
          : valueOf(ws.getRow(r).getCell(c).value);

        rawValues.push(raw);
        rawFields[headers[c - 1]] = raw;

        let effective = raw;

        if (isMergedChild) {
          effective = valueOf(ws.getCell(merge.start.row, merge.start.col).value);
        }

        values[headers[c - 1]] = effective;
        if (raw != null && String(raw).trim() !== "") hasData = true;
      }

      if (!hasData) continue;

      // Count how many columns support each vertical merged row group.
      const mergeSupport = new Map();

      for (const m of merges) {
        if (m.end.row <= m.start.row) continue;

        const key = `${m.start.row}-${m.end.row}`;
        mergeSupport.set(key, (mergeSupport.get(key) || 0) + 1);
      }

      const groupMerge = merges
        .filter(m =>
          m.end.row > m.start.row &&
          r >= m.start.row &&
          r <= m.end.row &&
          (mergeSupport.get(`${m.start.row}-${m.end.row}`) || 0) >= 2
        )
        .sort((a, b) =>
          (mergeSupport.get(`${b.start.row}-${b.end.row}`) || 0) -
          (mergeSupport.get(`${a.start.row}-${a.end.row}`) || 0)
        )[0] || null;

      const groupId = groupMerge
        ? `${ws.name}:${groupMerge.start.row}-${groupMerge.end.row}`
        : `${ws.name}:row-${r}`;

      const role = groupMerge && r > groupMerge.start.row
        ? "related-row-review"
        : "parent-candidate";

      const serviceDescription = String(
        values["Service Provided"] || ""
      ).trim();

      const hasPhysicalIdentifiers = Boolean(
        String(rawFields["SN."] || "").trim() ||
        String(rawFields["PART NO."] || "").trim()
      );

      const looksLikeSoftware = /\b(license|licence|subscription|software|suse|was|mq)\b/i
        .test(serviceDescription);

      const classification = groupMerge && r > groupMerge.start.row
        ? (hasPhysicalIdentifiers && !looksLikeSoftware
            ? "equipment_candidate"
            : "related_item_review")
        : (groupMerge
            ? "parent_service_candidate"
            : (serviceDescription
                ? "standalone_service_review"
                : "standalone_review"));

      const dateFields = [
        "Service Start Date",
        "Service End Date",
        "Invoice Date",
        "PO Date",
        "PO Date (2)"
      ];

      const normalizedDates = {};
      const dateIssues = [];

      for (const field of dateFields) {
        const original = values[field];

        const sourceValue = rawFields[field];
        const sourceText = sourceValue == null ? "" : String(sourceValue).trim();
        const originalText = original == null ? "" : String(original).trim();

        if (
          originalText === "" ||
          ["-", "?", "N/A", "NA"].includes(originalText.toUpperCase())
        ) {
          normalizedDates[field] = null;
          continue;
        }

        const parsed = parseImportDate(original);

        normalizedDates[field] = parsed
          ? parsed.toISOString().slice(0, 10)
          : null;

        const isOriginalSourceRow =
          sourceText !== "" &&
          !["-", "?", "N/A", "NA"].includes(sourceText.toUpperCase());

        if (!parsed && isOriginalSourceRow) {
          dateIssues.push({
            field,
            original: sourceValue,
            message: "Unrecognized date; manual review required."
          });
        }
      }

      const record = {
        sheetName: ws.name,
        rowNumber: r,
        groupId,
        groupRole: role,
        classification,
        requiresReview: classification !== "parent_service_candidate",
        values,
        rawValues,
        rawFields,
        normalizedDates,
        dateIssues
      };

      preview.push(record);

      for (const dateIssue of dateIssues) {
        issues.push({
          type: "date",
          sheet: ws.name,
          row: r,
          ...dateIssue
        });
      }
      if (!groups.has(groupId)) groups.set(groupId, []);
      groups.get(groupId).push(record);
      dataRows++;
      totalRows++;
    }

    for (const [groupId, rows] of groups) {
      if (rows.length > 1) {
        issues.push({
          type: "review",
          sheet: ws.name,
          groupId,
          parentRow: rows[0].rowNumber,
          relatedRows: rows.slice(1).map(x => x.rowNumber),
          message: "Merged group detected. Confirm parent service and related equipment before import."
        });
      }
    }

    sheets.push({
      name: ws.name,
      rowCount: ws.rowCount,
      columnCount: ws.columnCount,
      headerRow,
      headers,
      mergedRanges: ws.model.merges || [],
      dataRows,
      detectedGroups: groups.size
    });
  }

  return {
    sheets,
    preview,
    issues,
    summary: {
      totalSheets: sheets.length,
      totalRows,
      warningCount: issues.length
    }
  };
}

module.exports = { parseWorkbook };













