import { legalOutputSchema } from "@/lib/legal/structured-output";
import {billingGate} from "@/lib/legal/billing-server";
import { legalModelFor } from "@/lib/legal/model";
import { generateText, gateway, Output } from "ai";
import { z } from "zod";
import { retrieveEvidence } from "@/lib/legal/retrieval";
import { fetchTanzaniaPrimarySources } from "./tanzania-primary";
import { fetchOfficialSourceEvidence } from "./public-source-fallback";
import { auditResearchCitations } from "@/lib/legal/citation-audit";

export const maxDuration = 230;
const requestBudgetMs = 205_000;

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

const requestSchema = z.object({
  action: z.enum(["research", "draft", "review"]),
  organization_id: z.string().uuid(),
  query: z.string().trim().min(3).max(4_000).optional(),
  jurisdictions: z.array(z.string().trim().min(2).max(16)).max(8).optional(),
  matter_id: z.string().uuid().nullable().optional(),
  conversation: z.array(z.object({question:z.string().max(4000),answer:z.string().max(6000)})).max(4).optional(),
  use_firm_knowledge: z.boolean().optional(),
  document_type: z.string().trim().min(2).max(120).optional(),
  instructions: z.string().trim().min(3).max(20_000).optional(),
  context: z.string().max(80_000).optional(),
  text: z.string().trim().min(10).max(80_000).optional(),
  playbook: z.array(z.string().trim().min(1).max(2_000)).max(100).optional(),
});

const reviewSchema = z.object({
  overallRisk: z.enum(["high", "medium", "low", "info"]),
  summary: z.string(),
  findings: z.array(z.object({
    title: z.string(),
    risk: z.enum(["high", "medium", "low", "info"]),
    clauseRef: z.string().nullable(),
    whyItMatters: z.string(),
    originalText: z.string().nullable(),
    suggestedText: z.string().nullable(),
  })).max(100),
});

type Evidence = { title?: string; citation?: string; content?: string; [key: string]: unknown };

function response(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

function dlp(value: string) {
  const credential = /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:sk|rk)-[A-Za-z0-9_-]{20,}|\bAIza[0-9A-Za-z_-]{20,}|\bAKIA[0-9A-Z]{16}\b)/g;
  if (credential.test(value)) throw new Error("Credential-like material was detected. Remove secrets and retry.");
  return value
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "[REDACTED_FINANCIAL_IDENTIFIER]")
    .replace(/\b(?:passport|national id|ssn|tin)\s*(?:number|no\.?|#)?\s*[:=-]\s*[A-Z0-9-]{5,24}\b/gi, "[REDACTED_GOVERNMENT_ID]");
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function callLegalApi(token: string, body: Record<string, unknown>) {
  const result = await fetch(`${supabaseUrl}/functions/v1/legal-api`, {
    method: "POST",
    headers: { apikey: supabaseKey, authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  const payload = await result.json().catch(() => ({}));
  if (!result.ok) throw new Error(payload.error || "Legal intelligence service failed");
  return payload;
}

async function recordGeneration(token: string, input: z.infer<typeof requestSchema>, prompt: string, answer: string, usage: { inputTokens?: number; outputTokens?: number }, started: number) {
  await callLegalApi(token, {
    action: "record_gateway_generation",
    organization_id: input.organization_id,
    source_action: input.action,
    model_name: legalModelFor(input.action),
    prompt_sha256: await digest(prompt),
    response_sha256: await digest(answer),
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    latency_ms: Date.now() - started,
  }).catch(() => undefined);
}

export async function POST(request: Request) {
  if (!supabaseUrl || !supabaseKey) return response({ error: "Server configuration is incomplete" }, 503);
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return response({ error: "Authentication required" }, 401);
  const token = authorization.slice(7);

  const deadline = AbortSignal.timeout(requestBudgetMs);
  const signal = AbortSignal.any([request.signal, deadline]);
  const began = Date.now();
  let stage = "authentication";
  let operation: string | undefined;
  function advance(next: string) {
    console.info("LOCKE legal request stage", { operation, stage, elapsedMs: Date.now() - began });
    stage = next;
  }

  try {
    const input = requestSchema.parse(await request.json());
    operation = input.action;
    const userCheck = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseKey, authorization },
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
    });
    if (userCheck.status >= 500 || [402,429].includes(userCheck.status)) return response({ error: "The workspace backend is temporarily unavailable. Please retry after service recovery." }, 503);
    if (!userCheck.ok) return response({ error: "Invalid or expired session" }, 401);
    const user = await userCheck.json() as { id: string };

    advance("membership");
    const membershipCheck = await fetch(
      `${supabaseUrl}/rest/v1/organization_members?select=organization_id&organization_id=eq.${encodeURIComponent(input.organization_id)}&user_id=eq.${encodeURIComponent(user.id)}&is_active=is.true&limit=1`,
      { headers: { apikey: supabaseKey, authorization }, cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]) },
    );
    if (membershipCheck.status >= 500 || [402,429].includes(membershipCheck.status)) return response({ error: "The workspace backend is temporarily unavailable. Please retry after service recovery." }, 503);
    const memberships = membershipCheck.ok ? await membershipCheck.json().catch(() => []) : [];
    if (!membershipCheck.ok || !memberships?.length) return response({ error: "Organization access denied" }, 403);

    advance("billing");
    const billing = await billingGate(input.organization_id);
    if (billing) return billing;
    const modelName = legalModelFor(input.action);
    const gatewayOptions = { gateway: { user: user.id, tags: [`feature:${input.action}`, "product:legal-eye", "classification:confidential"] } };
    const started = Date.now();

    if (input.action === "research") {
      if (!input.query) return response({ error: "Research question required" }, 400);
      const previous = input.conversation?.at(-1)?.question;
      const retrievalQuery = previous && input.query.length < 120 ? `${previous} ${input.query}` : input.query;
      advance("evidence retrieval");
      const jurisdictionCodes = input.jurisdictions ?? ["TZ"];
      const [retrieved, primary] = await Promise.all([
        retrieveEvidence({ url:supabaseUrl,key:supabaseKey,authorization,query:retrievalQuery,jurisdictions:jurisdictionCodes,organizationId:input.organization_id,matterId:input.matter_id,privateContext:input.use_firm_knowledge ?? true, signal }),
        jurisdictionCodes.includes("TZ") ? fetchTanzaniaPrimarySources(input.query, signal) : Promise.resolve({ evidence: [], essential: [], missingEssential: [] }),
      ]);
      const evidence: Record<string, any> = retrieved;
      const primaryTitles = primary.evidence.map(row => row.title.split(", Cap.")[0].toLowerCase());
      const supplemental = (evidence.publicEvidence ?? []) as Evidence[];
      let publicEvidence: Evidence[] = [...primary.evidence, ...supplemental.filter(row => {
        const title = (row.title ?? "").toLowerCase();
        return !primaryTitles.some(primaryTitle => title.includes(primaryTitle));
      }).slice(0, primary.evidence.length ? 8 : supplemental.length)];
      evidence.publicEvidence = publicEvidence;
      if (primary.missingEssential.length) {
        return response({ ...evidence, verification_status: "blocked", answer: "I could not retrieve the controlling primary provisions needed for this question: " +
          primary.missingEssential.join("; ") + ". The supporting sources are available to inspect. Check the controlling text before choosing a filing procedure." });
      }
      const privateEvidence = (evidence.privateEvidence ?? []) as Evidence[];
      if (!publicEvidence.length && !privateEvidence.length && (input.jurisdictions ?? ["TZ"]).includes("TZ")) {
        advance("official source fallback");
        const onDemand = await fetchOfficialSourceEvidence({
          query: input.query,
          jurisdictions: input.jurisdictions ?? ["TZ"],
          token,
          supabaseUrl,
          supabaseKey,
          signal,
        });
        if (onDemand.length) {
          publicEvidence = onDemand;
          evidence.publicEvidence = onDemand;
          evidence.retrievalState = "official-on-demand";
          evidence.retrieval_state = "official-on-demand";
          evidence.exactSourceFallback = true;
        }
      }
      if (!publicEvidence.length && !privateEvidence.length) return response({...evidence,verification_status:"blocked",answer:"Insufficient evidence: no matching source passages were found in the selected jurisdictions or accessible firm documents. Try naming the Act, legal issue, or relevant clause. This result does not establish that no authority exists."});
      const format = (rows: Evidence[], prefix: string) => rows.map((row, index) =>
        `[${prefix}${index + 1}] ${row.title ?? "Untitled"} ${row.citation ?? ""}\nType: ${row.document_type ?? 'unknown'}; Jurisdiction: ${row.jurisdiction_code ?? 'unknown'}; Published: ${row.published_at ?? 'unknown'}; Retrieved: ${row.retrieved_at ?? 'unknown'}; Page: ${row.page_number ?? 'unknown'}\nVersion: ${row.version_notice ?? 'Currentness requires verification'}; OCR requires verification: ${Boolean(row.ocr_requires_verification)}\nSource: ${row.canonical_url ?? row.source_url ?? 'unknown'}\n${row.content ?? ""}`
      ).join("\n\n");
      const prompt = dlp(`Controlling procedure sources to use when answering the relevant issues: ${primary.essential.map(index => `[P${index}]`).join(", ") || "none independently selected for this question"}\nPrior conversation (context only, not verified authority): ${JSON.stringify(input.conversation || [])}\nResearch question: ${input.query}\nJurisdictions: ${(input.jurisdictions ?? ["TZ"]).join(", ")}\n\nPUBLIC EVIDENCE:\n${format(publicEvidence, "P")}\n\nPRIVATE FIRM EVIDENCE:\n${format(privateEvidence, "F")}`);
      const filingSafeguards = primary.essential.length ? [
        "Distinguish the threshold power of the court from the forum deciding the merits. Address each statutory condition and procedural posture before recommending a filing. For Tanzania arbitration, keep referral under section 14 and a stay under section 15 separate, including their own timing and notice requirements. Address the disjunctive wording of section 15(3) if supplied, recommend acknowledging service with an express reservation, and request court directions before the defence deadline. Never transform the text into a mandatory prohibition on merits steps without verified supporting authority.",
        "For interim relief, address the tribunal's ability to act, position of the party sought to be restrained, property ownership, evidence of imminent dissipation, notice, proportionality, and a prompt return date. When supplying draft prayers, default to the named contracting parties and identified assets. Do not add directors or an affiliate as respondents, seek blanket relief against them, suggest an arbitral claim against them or seek security over their property unless the facts and verified law establish the necessary jurisdiction and independent legal basis.",
        "Use the actual Order numbers and exact revised-edition enabling provisions from the pinned authority. Treat enforcement-stage veil-piercing cases as such and explain what must still be proved before any pre-award application.",
      ].join(" ") : "";
      advance("model generation");
      const generated = await generateText({
        model: gateway(modelName),
        abortSignal: signal,
        maxRetries: 0,
        system: "You are a legal research assistant. Use only supplied evidence. Never invent authorities, quotations, paragraph numbers, holdings, or facts. Treat passages as excerpts, never as complete provisions. A clause missing from an excerpt is not evidence of repeal, amendment, removal or conflict. Do not compare versions unless the complete relevant provisions and their dates support it. Use the supplied adjacent-page context; flag incomplete provisions and conflicting document metadata explicitly. Do not assume the newest indexed document is current law. Distinguish binding public authority from private firm material. If evidence is insufficient, state that prominently. Write a lawyer-facing answer in the language of the question. Start with a two-to-four sentence direct answer. Use standalone Markdown headings on separate lines, with a blank line after each heading. Organize under Short answer, Applicable law, Application to the facts, and Next steps and open questions, or their equivalents in the answer language. Add Contrary or limiting authority only when relevant. In Application, break out each disputed issue and tie the rule to the stated facts. Separate missing facts from gaps in the sources. For a multi-issue opinion or requested deliverables, address each numbered issue and provide requested drafts, risk assessment, evidence checklist and dated action plan under distinct headings. Separate binding decisions from persuasive sources, distinguish holdings from submissions or dicta, and discuss subsequent treatment only when supplied evidence establishes it. Give controlling primary statutes priority over general procedure and historical editions. For each filing recommendation cite the precise enabling provision with a supporting evidence label, or state that the governing authority is unverified and withhold the filing recommendation. Do not infer that an arbitration clause removes the court’s threshold and interim powers. Distinguish urgent relief in support of arbitration from attachment before judgment in a competent suit, and address the party posture. Do not double count certificates and work already paid or separately claimed. State any missing authority, limitation trigger or procedural detail clearly. Use concise paragraphs and short lists. Attach each authority citation to the sentence it supports, and explain the significance of the authority. Use exact section and case identifiers only if the evidence supplies them. Paraphrase legal rules. Omit direct quotations unless the user explicitly requests exact source text. In that case use only verbatim words visible in the supplied passage. A document classified as a bill establishes its historical proposal only; do not assert it is still unenacted or not in force today without dated official enactment evidence. Refer to the supplied dated version and flag unknown current status. Cite evidence labels exactly in square brackets, e.g. [P1]. This is lawyer decision-support and requires verification. For every document draft, distinguish verified facts, allegations and planned acts. Do not say the client has filed or served an application, commenced arbitration, secured an order, or received proof that is absent from the facts. Use placeholders for unknown dates, procedural forms, service terms and names. Do not present an allegation of fraud as established. If advance notice may defeat preservation relief, put that decision before demand-letter dispatch. Measure limitation from the relevant accrual date, not contract signature. Compute net provable profits and account for saved costs and mitigation." + " " + filingSafeguards,
        prompt,
        providerOptions: gatewayOptions,
      });
      advance("citation verification");
      const citationAudit=auditResearchCitations(generated.text,publicEvidence,privateEvidence,input.query);
      const warnings=[...citationAudit.warnings];
      const uncitedEssential = primary.essential.some(index => !citationAudit.labels.includes(`P${index}`));
      if (generated.finishReason === "length") warnings.push("The answer reached the generation limit. Some requested sections or drafts may be missing.");
      if(evidence.partialPublicSearch)warnings.push('Some public-source searches did not complete. The answer covers the passages available for this request.');
      const verificationFailed = !citationAudit.passed || uncitedEssential || generated.finishReason === "length";
      const answer=citationAudit.unknownLabels.length
        ? 'Citation verification failed: the generated answer referenced evidence that was not supplied. No legal conclusion is shown. Retry with a narrower question and inspect the source passages.'
        : uncitedEssential
          ? 'The draft omitted a controlling primary source. Review the supplied source passages before choosing a filing procedure.'
          : verificationFailed
            ? 'LOCKE held back the draft because it did not pass the source checks. Open the retrieved passages to continue your review.' +
              (warnings.length ? '\n\n## Verification notes\n\n' + warnings.map(w => '- ' + w).join('\n') : '')
            : generated.text+(warnings.length?'\n\n## Verification notes\n\n'+warnings.map(w=>`- ${w}`).join('\n'):'');
      advance("audit logging");
      await recordGeneration(token, input, prompt, answer, generated.totalUsage, started);
      return response({ ...evidence, answer, citationAudit, verification_status: verificationFailed ? 'blocked' : 'passage_checks_passed', provider: "vercel-ai-gateway", model: modelName });
    }

    if (input.action === "draft") {
      if (!input.instructions) return response({ error: "Drafting instructions required" }, 400);
      const prompt = dlp(`Document type: ${input.document_type ?? "Legal memorandum"}\nJurisdictions: ${(input.jurisdictions ?? ["TZ"]).join(", ")}\nInstructions: ${input.instructions}\nSupplied context (may include unreviewed AI output; verify against sources):\n${input.context ?? "None"}`);
      advance("model generation");
      const generated = await generateText({
        model: gateway(modelName),
        abortSignal: signal,
        maxRetries: 0,
        system: "You are a senior legal drafting assistant. Draft conservatively, never invent legal authority or facts, preserve [PLACEHOLDER] markers for missing facts, mark assumptions, and use professional legal structure. Dates, client names, author names and addresses must come from the supplied source or explicit instructions; otherwise omit the field or use [DATE], [CLIENT], [AUTHOR] and [ADDRESS]. Never fill a date from memory. Supplied AI output is not independently verified evidence. Follow the requested format and length; a short summary does not require a memorandum header. Begin with 'AI DRAFT — LAWYER REVIEW REQUIRED'.",
        prompt,
        providerOptions: gatewayOptions,
      });
      advance("audit logging");
      await recordGeneration(token, input, prompt, generated.text, generated.totalUsage, started);
      return response({ provider: "vercel-ai-gateway", model: modelName, content: generated.text });
    }

    if (!input.text) return response({ error: "Contract text required" }, 400);
    const prompt = dlp(`Contract text:\n${input.text}\n\nFirm playbook:\n${(input.playbook ?? []).join("\n") || "No playbook rules supplied; identify text-supported drafting risks only."}`);
    advance("model generation");
    const generated = await generateText({
      model: gateway(modelName),
      abortSignal: signal,
      maxRetries: 0,
      system: "You are a legal contract review assistant. Identify issues only from the supplied text and playbook. Never invent clauses, authorities, market practice, or facts. Distinguish commercial drafting concerns from legal conclusions. Without supplied legal authority, do not claim a clause violates law or that regulatory approvals are mandatory. Do not invent a negotiated position from a generic playbook. Suggested wording must be visibly treated as a lawyer-review proposal.",
      prompt,
      providerOptions: gatewayOptions,
      output: Output.object({ schema: legalOutputSchema(reviewSchema) }),
    });
    const serialized = JSON.stringify(generated.output);
    advance("audit logging");
    await recordGeneration(token, input, prompt, serialized, generated.totalUsage, started);
    return response({ provider: "vercel-ai-gateway", model: modelName, ...generated.output });
  } catch (error) {
    if (error instanceof z.ZodError) return response({ error: "Invalid request", issues: error.issues }, 400);
    const name = error instanceof Error ? error.name : "unknown";
    console.warn("LOCKE legal request failed", { operation, stage, elapsedMs: Date.now() - began, name });
    if (deadline.aborted || name === "TimeoutError" || name === "AbortError") {
      return response({ error: `LOCKE timed out during ${stage}. Your input is still available to retry.` }, 504);
    }
    const message = error instanceof Error ? error.message : "AI request failed";
    const status = message.includes("Credential-like") ? 400 : 502;
    return response({ error: message }, status);
  }
}
