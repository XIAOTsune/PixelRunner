export function normalizeDetailTransferOutputMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  return mode === "grouped" || mode === "compensation" ? mode : "merged";
}
