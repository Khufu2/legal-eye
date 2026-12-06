import { getResolvedPDFJS } from "unpdf";

const oag = (id: number) => `https://oagmis.oag.go.tz/portal/acts/revised/${id}/download`;
const arbitration = { title: "Arbitration Act, Cap. 15 R.E. 2023", url: oag(120), document_type: "legislation" };
const contract = { title: "Law of Contract Act, Cap. 345 R.E. 2023", url: oag(448), document_type: "legislation" };
const civil = { title: "Civil Procedure Code, Cap. 33 R.E. 2023", url: oag(138), document_type: "legislation" };
const companies = { title: "Companies Act, Cap. 212 R.E. 2023", url: oag(316), document_type: "legislation" };
const cases = {
  apak: { title: "Apak Steel Industries Ltd v Petra Construction Co Ltd & another", citation: "Civil Case No. 174 of 2023 (31 July 2024)", court: "High Court", url: "https://media.tanzlii.org/media/judgment/314518/source_file/57c306c49d109ce9/CIVIL_CASE_NO._174_OF_2023_APAK_STEEL.pdf", document_type: "judgment" },
  sea: { title: "Sea Saigon Shipping Ltd v Mohamed Enterprises (T) Ltd", citation: "[2005] TZCA 36 (11 August 2005)", court: "Court of Appeal", url: "https://media.tanzlii.org/media/judgment/259344/source_file/sea-saigon-shipping-limited-vs-mohamed-enterprises-t-limited-2005-tzca-36-11-august-200.pdf", document_type: "judgment" },
  sero: { title: "Sero Lease and Finance Ltd & another v Hilda Amos Mayenga & others", citation: "[2026] TZCA 624 (3 June 2026)", court: "Court of Appeal", url: "https://sheriahub.com/cases/tz/caselaw/sero-lease-finance-selfina-another-vs-hilda-amos-mayenga-others-civil-appeal-no-864-of-2025-2026-tzca-624-3-june-2026-2ef25ced3bba705d.pdf", document_type: "judgment" },
};

type Source = { title: string; url: string; document_type: string; citation?: string; court?: string };
type Pin = { source: Source; pages: number[]; anchor?: RegExp; label: string };
type Evidence = {
  title: string; citation: string; court?: string; content: string; canonical_url: string;
  source_url: string; page_number: number; jurisdiction_code: string; document_type: string;
  source_kind: string; version_notice: string;
};

function pinsFor(query: string): Pin[] {
  const arbitrationQuestion = /\barbitrat(?:ion|or|e|ing)\b|\barbitral\b/i.test(query);
  const stay = arbitrationQuestion && /\bstay(?:ing)?\b|\bjurisdiction\b|\bcourt proceedings\b/i.test(query);
  const interim = /\binjunction|\basset preserv|\battachment before judgment|\bfreezing|\bdissipat/i.test(query);
  const contractQuestion = /\bcontract\b|\bcertified invoices?\b/i.test(query);
  const corporate = /\bcorporate veil\b|\bfraudulent trading\b|\bdirectors?\b.*\bassets?\b|\bassets?\b.*\bdirectors?\b/i.test(query);
  const damages = /\bdamages\b|\bloss of .*profit|\bcompensation\b|\bcontractual interest\b/i.test(query);
  const limitation = /\blimitation\b|\btime[- ]bar\b|\bprescription\b/i.test(query);
  return [
    ...(stay ? [
      { source: arbitration, pages: [12, 13], anchor: /grant a stay/i, label: "Arbitration Act stay and referral (ss. 14–16)" },
      { source: { title: "High Court (Commercial Division) Procedure Rules, 2012, amended in 2019", url: "https://africanlii.org/en/akn/tz/act/gn/2012/250/eng%402019-02-01/source.pdf", document_type: "legislation" }, pages: [16, 17], label: "Service, defence deadline and default judgment" },
      { source: cases.apak, pages: [8, 9], label: "Formal stay application in a construction dispute" },
    ] : []),
    ...(interim ? [
      ...(arbitrationQuestion ? [{ source: arbitration, pages: [33, 34], anchor: /preserving evidence or assets/i, label: "Arbitration Act interim court powers (s. 51)" }] : []),
      { source: civil, pages: [229, 230], label: "Order XXXVI rules 6–7: attachment before judgment and security" },
      { source: civil, pages: [231, 232], label: "Order XXXVII rules 1–4: temporary injunction and notice" },
      { source: cases.sea, pages: [22, 23, 24, 25], label: "Court of Appeal on attachment before judgment" },
    ] : []),
    ...(contractQuestion && /\bterminat|breach|\bnotice\b/i.test(query) ? [
      { source: contract, pages: [22, 25], label: "Contract repudiation, reciprocal performance, and delay" },
    ] : []),
    ...(contractQuestion && damages ? [
      { source: contract, pages: [30, 31], label: "Contract damages, stipulated penalties and remedies" },
    ] : []),
    ...(corporate ? [
      { source: companies, pages: [146, 273, 274, 275], label: "Directors’ duties and avoidance of related-party transfers" },
      { source: companies, pages: [287, 288, 289], label: "Misfeasance, fraudulent trading and wrongful trading" },
      { source: cases.sero, pages: [11, 12, 16, 17, 18], label: "Court of Appeal on concealment of company assets" },
    ] : []),
    ...(limitation ? [
      { source: { title: "Law of Limitation Act, Cap. 89 R.E. 2023", url: oag(194), document_type: "legislation" }, pages: [6, 17, 29], label: "Accrual, fraud and limitation schedule" },
    ] : []),
    ...(/\bevidentiary burden\b|\bburden of proof\b/i.test(query) ? [
      { source: { title: "Evidence Act, Cap. 6 R.E. 2023", url: "https://www.oag.go.tz/uploads/documents/en-1766489065-THE%20EVIDENCE%20ACT.pdf", document_type: "legislation" }, pages: [53, 54], label: "Burden of proof in court" },
    ] : []),
    ...(arbitrationQuestion && /\binterest\b|\bcosts\b/i.test(query) ? [
      { source: arbitration, pages: [36, 37, 42, 43], label: "Arbitral remedies, interest and costs" },
    ] : []),
  ];
}

async function readPages(source: Source, pages: number[], signal: AbortSignal) {
  const file = await fetch(source.url, { signal, next: { revalidate: 3600 } });
  if (!file.ok || new URL(file.url).hostname !== new URL(source.url).hostname) throw new Error("Primary source unavailable");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 12 * 1024 * 1024 || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") throw new Error("Invalid primary PDF");
  signal.throwIfAborted();
  const { getDocument } = await getResolvedPDFJS();
  const task = getDocument({ data: bytes, useSystemFonts: true, disableFontFace: true });
  let cleanup: Promise<void> | undefined;
  const dispose = () => cleanup ??= task.destroy().catch(() => undefined);
  const abort = () => { void dispose(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    const pdf = await task.promise;
    return new Map(await Promise.all(pages.filter(page => page <= pdf.numPages).map(async page => {
      const content = await (await pdf.getPage(page)).getTextContent();
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
      return [page, text] as const;
    })));
  } finally {
    signal.removeEventListener("abort", abort);
    await dispose();
  }
}

/** Fetch specific pages from primary sources when the subject calls for them. */
export async function fetchTanzaniaPrimarySources(query: string, outerSignal: AbortSignal) {
  const pins = pinsFor(query);
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(22_000)]);
  const sources = new Map(pins.map(pin => [pin.source.url, pin.source] as const));
  const documents = new Map(await Promise.all([...sources].map(async ([url, source]) => {
    const pages = [...new Set(pins.filter(pin => pin.source.url === url).flatMap(pin => pin.pages))];
    const content = await readPages(source, pages, signal).catch(() => new Map<number, string>());
    return [url, content] as const;
  })));
  const evidence: Evidence[] = [];
  const essential: number[] = [];
  const missingEssential: string[] = [];
  for (const pin of pins) {
    const pages = documents.get(pin.source.url);
    const content = pin.pages.map(page => {
      const text = pages?.get(page);
      return text && text.length > 80 ? `[PDF page ${page}]\n${text}` : "";
    }).filter(Boolean).join("\n\n");
    if (pin.anchor && !pin.anchor.test(content.replace(/\s+/g, " "))) {
      missingEssential.push(pin.label);
      continue;
    }
    if (!content) continue;
    const source = pin.source;
    if (pin.anchor) essential.push(evidence.length + 1);
    evidence.push({
      title: source.title, citation: [source.citation, pin.label].filter(Boolean).join(" · "),
      court: source.court, content: content.slice(0, 8_500), page_number: pin.pages[0],
      canonical_url: source.url + "#page=" + pin.pages[0], source_url: source.url,
      jurisdiction_code: "TZ", document_type: source.document_type, source_kind: "primary-pinpoint",
      version_notice: source.document_type === "legislation" ? "Government Printer revised edition. Check later amendments separately." : "Published judgment text. Check subsequent treatment separately.",
    });
  }
  return { evidence, essential, missingEssential };
}
