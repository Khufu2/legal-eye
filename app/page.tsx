"use client";

import {appOrigin} from "@/lib/legal/app-origin";
import { useEffect, useMemo, useRef, useState } from "react";
import { GoogleDriveImport } from "@/components/google-drive-import";
import "./connections/connections.css";
import {
  Activity, Archive, Menu, Moon, Sun, ArrowUpRight, BookOpen, Bot, BriefcaseBusiness, Check, ChevronDown,
  ChevronRight, CircleAlert, ClipboardCheck, Clock3, Columns3, Command as CommandIcon,
  FileClock, FilePenLine, Files, FolderLock, Gavel, Globe2, LibraryBig, ListChecks,
  LockKeyhole, MessageSquareText, MoreHorizontal, PanelRightOpen, Play, Plus, Search,
  Database, Eye, Settings, Network, ShieldCheck, Sparkles, Table2, Trash2, Upload, Users, Workflow, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { AgentLive, ListsLive, MattersLive, MonitorsLive, SkillsLive, TablesLive, WorkflowsLive } from "@/components/legal-eye-live";
import { EditorLive } from "@/components/legal-eye-editor";
import { PortalHostPro } from "@/components/legal-eye-portal-host";
import { ResearchHome, ResearchLive, LockeMark } from "@/components/legal-eye-research";
import {downloadDocx} from "@/lib/legal/docx";
import {workspace} from "@/lib/legal/client";
import { authRequest, authErrorMessage, validateAuthFields, type AuthFields } from "@/lib/legal/auth-errors";
import { safeSessionStorage, safeLocalStorage } from "@/lib/auth/browser-storage";
import { track } from "@/lib/telemetry";
import {readAuthCallback} from "@/lib/legal/auth-callback";
import { TrustLive } from "@/components/legal-eye-trust-live";
import {LockeConsultations} from "@/components/locke-consultations";
import {LockeBilling} from "@/components/locke-billing";
import {LockeSettings} from "@/components/locke-settings";
import { LockeAssistant } from "@/components/locke-assistant";

type View = "ask"|"research"|"draft"|"review"|"tables"|"lists"|"matters"|"vault"|"portal"|"agent"|"skills"|"workflows"|"monitor"|"trust"|"settings"|"trial"|"consultations";
type Tone = "neutral"|"green"|"blue"|"amber"|"red";
type CorpusDocument = { title:string; citation:string|null; published_at:string|null; canonical_url:string|null; jurisdiction_code:string; document_type:string };
type VaultDocument = { id:string; title:string; file_name:string|null; status:string; created_at:string; size_bytes:number|null };
type WorkspaceIdentity = { refresh_token?:string; expires_at?:number; access_token:string; user:{ id:string; email?:string }; role:string; organization_id:string };
type CorpusStats = { TZ:number; UK:number; EU:number; searchable:number|null };
type ReviewFinding = { id?:string; status?:string; title:string; clauseRef:string|null; risk:"high"|"medium"|"low"|"info"; whyItMatters:string; originalText?:string|null; suggestedText?:string|null };

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const primary = [
  ["ask","Assistant",MessageSquareText],["research","Research",Search],["draft","Editor",FilePenLine],
  ["review","Review",ClipboardCheck],["tables","Review tables",Table2],["lists","Lists",ListChecks],
] as const;
const context = [["matters","Matters",BriefcaseBusiness],["vault","Vault",FolderLock],["portal","Portal",Globe2]] as const;
const intelligence = [["agent","Agents",Bot],["skills","Skills",Sparkles],["workflows","Workflows",Workflow],["monitor","Horizon scanning",Activity],["trust","Governance",ShieldCheck],["settings","Settings",Settings],["consultations","Consultations",Users]] as const;
const billingVisible = process.env.NEXT_PUBLIC_LOCKE_BILLING_VISIBLE === "1";
const allNav = [...primary,...context,...intelligence];

function ToneBadge({children,tone="neutral"}:{children:React.ReactNode;tone?:Tone}) {
  return <Badge className={"tone-badge tone-"+tone}>{children}</Badge>;
}
function Header({title,meta,action}:{title:string;meta:string;action?:React.ReactNode}) {
  return <div className="section-header"><div><h1>{title}</h1><p>{meta}</p></div>{action}</div>;
}
function VaultView({identity,documents,connect,refresh,loading,error}:{identity:WorkspaceIdentity|null;documents:VaultDocument[];connect:()=>void;refresh:()=>void;loading:boolean;error:string}) {
  const [uploadError,setUploadError]=useState("");
  const input=useRef<HTMLInputElement>(null),[uploading,setUploading]=useState(false),[filter,setFilter]=useState(""),[showArchived,setShowArchived]=useState(false),[preview,setPreview]=useState<{title:string;text:string}|null>(null);
  useEffect(()=>{if(!identity)return;const timer=window.setInterval(refresh,10000);return()=>window.clearInterval(timer)},[identity]);
  const viewText=async(id:string)=>{if(!identity)return;try{const chunks=await workspace<Array<{page_number:number|null;content:string}>>(identity,`document_chunks?select=page_number,content&document_id=eq.${id}&order=id.asc&limit=150`);setPreview({title:documents.find(d=>d.id===id)?.title||"Source",text:chunks.map(c=>`${c.page_number?`Page ${c.page_number}\n`:""}${c.content}`).join("\n\n")||"No searchable passages yet. Retry processing or refresh after processing finishes."});}catch(e){toast.error(e instanceof Error?e.message:"Source unavailable");}};
  const retry=async(id:string)=>{if(!identity)return;try{const r=await fetch("/api/process-document",{method:"POST",headers:{Authorization:`Bearer ${identity.access_token}`,"content-type":"application/json"},body:JSON.stringify({document_id:id,organization_id:identity.organization_id})});const result=await r.json();if(!r.ok)throw new Error(result.error);toast.success("Processing requested");refresh();}catch(e){toast.error(e instanceof Error?e.message:"Processing failed");}};
  const archiveDocument=async(id:string,title:string)=>{if(!identity)return;if(!window.confirm(`Archive "${title}"? It will stop appearing in document pickers, but the record remains auditable.`))return;try{await workspace(identity,`documents?id=eq.${id}&organization_id=eq.${identity.organization_id}`,{method:"PATCH",body:JSON.stringify({status:"archived",updated_at:new Date().toISOString()})});toast.success("Document archived");refresh();}catch(e){toast.error(e instanceof Error?e.message:"Document could not be archived");}};
  const deleteDocument=async(id:string,title:string)=>{if(!identity)return;if(!["owner","admin","partner"].includes(identity.role)){toast.error("Only an owner, admin, or partner can permanently delete vault files.");return;}if(!window.confirm(`Permanently delete "${title}"? This removes the stored file, processed text, reviews and linked extraction rows. This cannot be undone.`))return;try{const response=await fetch(`/api/private-document/${encodeURIComponent(id)}`,{method:"DELETE",headers:{Authorization:`Bearer ${identity.access_token}`}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||"Document could not be deleted");toast.success("Document permanently deleted");refresh();}catch(e){toast.error(e instanceof Error?e.message:"Document could not be deleted");}};
  const upload=async(file?:File)=>{
    if(!file)return;
    if(file.size>20_971_520){toast.error("Choose a document under 20 MB.");return false;}
    if(!identity){connect();toast("Sign in to your organization before uploading.");return false;}
    setUploadError("");setUploading(true);
    try{
      const documentId=crypto.randomUUID();
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]+/g,"-");
      const storagePath=`${identity.organization_id}/${crypto.randomUUID()}/${safeName}`;
      const stored=await fetch(`${SUPABASE_URL}/storage/v1/object/firm-vault/${storagePath.split("/").map(encodeURIComponent).join("/")}`,{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token,"content-type":file.type||"application/octet-stream","x-upsert":"false"},body:file});
      if(!stored.ok)throw new Error((await stored.json().catch(()=>null))?.message||"Secure upload failed");
      const created=await fetch(SUPABASE_URL+"/rest/v1/documents",{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token,"content-type":"application/json",Prefer:"return=minimal"},body:JSON.stringify({id:documentId,organization_id:identity.organization_id,title:file.name.replace(/\.[^.]+$/,""),file_name:file.name,mime_type:file.type||null,storage_path:storagePath,size_bytes:file.size,status:"uploaded",jurisdiction_codes:["TZ"],uploaded_by:identity.user.id,metadata:{upload_channel:"legal-eye-web",classification:"confidential"}})});
      if(!created.ok)throw new Error((await created.json().catch(()=>null))?.message||"Document record could not be created");
      const process=await fetch("/api/process-document",{method:"POST",headers:{Authorization:"Bearer "+identity.access_token,"content-type":"application/json"},body:JSON.stringify({document_id:documentId,organization_id:identity.organization_id})});
      const job=await process.json().catch(()=>({}));
      if(!process.ok)throw new Error(job?.error||"Document processing could not be queued");
      toast.success("Document secured",{description:job.status==="complete"?"Searchable text is ready. Compare OCR results against scanned originals.":"Private text extraction is processing."});refresh();return true;
    }catch(error){setUploadError(error instanceof Error?error.message:"Upload failed");refresh();return false;}finally{setUploading(false);if(input.current)input.current.value=""}
  };
  const display=documents.filter(d=>(showArchived||d.status!=="archived")&&`${d.title} ${d.file_name}`.toLowerCase().includes(filter.toLowerCase())).map(d=>[d.id,d.title,d.status,d.file_name||"Private document"]);
  return <div className="view-pad"><Header title="Private knowledge" meta="Upload client and firm documents here, then use Ready files across LOCKE." action={<><input ref={input} hidden type="file" accept=".pdf,.docx,.txt,.md" onChange={event=>upload(event.target.files?.[0])}/><Button onClick={()=>identity?input.current?.click():connect()} disabled={uploading}><Upload/> {uploading?"Securing…":"Upload"}</Button></>}/><div className="workspace-tip"><FolderLock/><span><b>Document flow:</b> Upload a file → wait for <strong>Ready</strong> → select it in Review, Tables, Skills, Agent or Workflows. Archive old test files here before handing the workspace to a lawyer.</span></div><GoogleDriveImport enabled={!!identity} busy={uploading} contextKey={`${identity?.user.id||""}:${identity?.organization_id||""}`} onFile={upload}/>{uploadError && <div className="inline-error" role="alert">{uploadError}</div>}<div className="vault-toolbar"><Input aria-label="Search private documents" placeholder="Search your documents…" value={filter} onChange={e=>setFilter(e.target.value)}/><label><input type="checkbox" checked={showArchived} onChange={e=>setShowArchived(e.target.checked)}/> Show archived</label></div><div className="vault-grid"><section>{error&&<div className="inline-error" role="alert">{error}<Button variant="outline" onClick={refresh}>Retry</Button></div>}{loading&&!documents.length?<div className="empty-live" role="status"><Clock3/><h2>Loading private documents…</h2><p>Checking your firm’s vault.</p></div>:display.length?display.map(x=><div className={"vault-document status-"+x[2]} key={x[0]}><i><FolderLock/></i><span><b>{x[1]}</b><small><strong>{x[2]}</strong> · {x[3]}</small></span>{x[2]==="ready"&&<><Button variant="ghost" onClick={()=>void viewText(x[0])}>Open text</Button><Button variant="outline" onClick={()=>window.location.assign(`/?view=agent&document_id=${encodeURIComponent(x[0])}`)}><Bot/> Use in Agent</Button></>}{x[2]!=="ready"&&x[2]!=="archived"&&<Button variant="outline" onClick={()=>void retry(x[0])}>Retry processing</Button>}{x[2]!=="archived"&&<Button variant="ghost" className="destructive-link" onClick={()=>void archiveDocument(x[0],x[1])}><Archive/> Archive</Button>}{["owner","admin","partner"].includes(identity?.role||"")&&<Button variant="ghost" className="destructive-link" onClick={()=>void deleteDocument(x[0],x[1])}><Trash2/> Delete</Button>}</div>):<div className="empty-live"><FolderLock/><h2>{identity?"Your vault is empty":"Sign in to open the vault"}</h2><p>{identity?"Upload the first real client document.":"Private knowledge is available only to organization members."}</p></div>}</section><aside><ShieldCheck/><h2>Private Firm Intelligence</h2><p>Client content is permission-filtered before retrieval. Public and firm graphs stay separate and every agent action is auditable.</p>{[["Storage","Private document storage"],["Access","Firm and matter permissions"],["Generated work","Lawyer review required"],["Supported files","PDF, Word and text"]].map(x=><div key={x[0]}><span>{x[0]}</span><b>{x[1]}</b></div>)}</aside></div><Dialog open={!!preview} onOpenChange={open=>{if(!open)setPreview(null)}}><DialogContent className="vault-preview"><DialogHeader><DialogTitle>{preview?.title}</DialogTitle><DialogDescription>Exact processed source text</DialogDescription></DialogHeader><pre>{preview?.text}</pre></DialogContent></Dialog></div>;
}
function ReviewView({identity,connect,documents,refresh}:{identity:WorkspaceIdentity|null;connect:()=>void;documents:VaultDocument[];refresh:()=>void}) {
  const [contract,setContract]=useState(""),[findings,setFindings]=useState<ReviewFinding[]>([]),[reviewing,setReviewing]=useState(false),[selectedDocument,setSelectedDocument]=useState(""),[reviewProjectId,setReviewProjectId]=useState<string|null>(null),[loadedTitle,setLoadedTitle]=useState("Pasted agreement text");
  const [reviewError,setReviewError]=useState("");
  const [reviewInstructions,setReviewInstructions]=useState("Identify text-supported risks in termination, payment, confidentiality, liability and unilateral changes. Explain commercial imbalance without claiming illegality. Do not assume regulatory approvals or missing legal requirements without supplied authority.");
  const [history,setHistory]=useState<Array<{id:string;document_id:string;created_at:string;overall_risk:string}>>([]);
  const loadHistory=async()=>{if(identity)setHistory(await workspace(identity,`review_projects?select=id,document_id,created_at,overall_risk&organization_id=eq.${identity.organization_id}&order=created_at.desc&limit=50`));};
  useEffect(()=>{void loadHistory().catch(()=>undefined)},[identity]);
  const openReview=async(id:string)=>{if(!identity)return;try{const rows=await workspace<Array<{id:string;status:string;title:string;risk:ReviewFinding['risk'];clause_ref:string;why_it_matters:string;original_text:string;suggested_text:string}>>(identity,`review_findings?review_project_id=eq.${id}&order=created_at.asc`);setFindings(rows.map(r=>({id:r.id,status:r.status,title:r.title,risk:r.risk,clauseRef:r.clause_ref,whyItMatters:r.why_it_matters,originalText:r.original_text,suggestedText:r.suggested_text})));setReviewProjectId(id);const project=history.find(p=>p.id===id);setLoadedTitle(documents.find(d=>d.id===project?.document_id)?.title||"Saved review");setSelectedDocument(project?.document_id||"");setContract("");}catch(e){toast.error(e instanceof Error?e.message:"Review could not be reopened");}};
  const decide=async(finding:ReviewFinding,status:string)=>{if(!identity||!finding.id)return;try{await workspace(identity,`review_findings?id=eq.${finding.id}`,{method:"PATCH",body:JSON.stringify({status})});setFindings(rows=>rows.map(r=>r.id===finding.id?{...r,status}:r));}catch(e){toast.error(e instanceof Error?e.message:"Finding update failed");}};
  const exportWord=()=>downloadDocx(`Contract review — ${loadedTitle}`,findings.map((f,i)=>`## ${i+1}. ${f.title}\nRisk: ${f.risk} · Status: ${f.status||"open"}\n${f.whyItMatters}\n\nOriginal: ${f.originalText||"Not quoted"}\nProposed wording: ${f.suggestedText||"None"}\nSource: ${f.clauseRef||"Document text"}`).join("\n\n"));
  const authHeaders=identity?{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token}:null;
  const resetResults=()=>{setFindings([]);setReviewProjectId(null)};
  const loadDocument=async(id:string)=>{
    setSelectedDocument(id);resetResults();
    if(!id){setContract("");setLoadedTitle("Pasted agreement text");return;}
    if(!identity){connect();return;}
    const doc=documents.find(item=>item.id===id);setLoadedTitle(doc?.title||"Private document");
    try{
      const response=await fetch(SUPABASE_URL+`/rest/v1/document_chunks?select=clause_number,paragraph_number,page_number,content&document_id=eq.${encodeURIComponent(id)}&order=id.asc&limit=1000`,{headers:authHeaders!});
      const chunks=await response.json();
      if(!response.ok)throw new Error(chunks?.message||"Document text could not be loaded");
      if(!chunks.length){setContract("");throw new Error(`Processing has not produced searchable text for ${doc?.title||"this document"} yet (${doc?.status||"unknown"}).`)}
      setContract(chunks.map((chunk:{clause_number?:string;paragraph_number?:string;page_number?:number;content:string})=>{const ref=chunk.clause_number||chunk.paragraph_number||(chunk.page_number?`page ${chunk.page_number}`:null);return `${ref?`[${ref}] `:""}${chunk.content}`}).join("\n\n"));
      toast.success("Processed document loaded",{description:`${chunks.length} exact source chunks are available for review.`});
    }catch(error){toast.error(error instanceof Error?error.message:"Document text could not be loaded")}
  };
  const createPastedSource=async()=>{
    if(!identity)throw new Error("Sign in required");
    const documentId=crypto.randomUUID();
    const blob=new Blob([contract],{type:"text/plain;charset=utf-8"});
    const stamp=new Date().toISOString().replace(/[:.]/g,"-");
    const fileName=`pasted-contract-${stamp}.txt`,storagePath=`${identity.organization_id}/${crypto.randomUUID()}/${fileName}`;
    const stored=await fetch(`${SUPABASE_URL}/storage/v1/object/firm-vault/${storagePath.split("/").map(encodeURIComponent).join("/")}`,{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token,"content-type":"text/plain;charset=utf-8","x-upsert":"false"},body:blob});
    if(!stored.ok)throw new Error((await stored.json().catch(()=>null))?.message||"Pasted source could not be secured");
    const created=await fetch(SUPABASE_URL+"/rest/v1/documents",{method:"POST",headers:{...authHeaders!,"content-type":"application/json",Prefer:"return=minimal"},body:JSON.stringify({id:documentId,organization_id:identity.organization_id,title:`Pasted contract · ${new Date().toLocaleDateString()}`,file_name:fileName,mime_type:"text/plain",storage_path:storagePath,size_bytes:blob.size,status:"uploaded",jurisdiction_codes:["TZ"],uploaded_by:identity.user.id,metadata:{upload_channel:"review-paste",classification:"confidential"}})});
    if(!created.ok)throw new Error((await created.json().catch(()=>null))?.message||"Pasted source record could not be created");
    await fetch("/api/process-document",{method:"POST",headers:{Authorization:"Bearer "+identity.access_token,"content-type":"application/json"},body:JSON.stringify({document_id:documentId,organization_id:identity.organization_id})});refresh();
    return documentId;
  };
  const persistReview=async(documentId:string,data:{overallRisk?:string;summary?:string;provider?:string;findings?:ReviewFinding[]})=>{
    if(!identity)throw new Error("Sign in required");
    const allowed=new Set(["high","medium","low","info"]),risk=allowed.has(data.overallRisk||"")?data.overallRisk:"info";
    const project=await fetch(SUPABASE_URL+"/rest/v1/review_projects",{method:"POST",headers:{...authHeaders!,"content-type":"application/json",Prefer:"return=representation"},body:JSON.stringify({organization_id:identity.organization_id,document_id:documentId,created_by:identity.user.id,overall_risk:risk,status:"complete",summary:{finding_count:data.findings?.length||0,provider:data.provider||"unknown",summary:data.summary||null,source:"legal-eye-web"}})});
    const projects=await project.json();
    if(!project.ok||!projects?.[0]?.id)throw new Error(projects?.message||"Review project could not be saved");
    const projectId=projects[0].id as string;
    if(data.findings?.length){
      const saved=await fetch(SUPABASE_URL+"/rest/v1/review_findings",{method:"POST",headers:{...authHeaders!,"content-type":"application/json",Prefer:"return=minimal"},body:JSON.stringify(data.findings.map(f=>({review_project_id:projectId,title:f.title||"Finding",risk:allowed.has(f.risk)?f.risk:"info",clause_ref:f.clauseRef||null,why_it_matters:f.whyItMatters||null,original_text:f.originalText||null,suggested_text:f.suggestedText||null,status:"open",metadata:{provider:data.provider||"unknown"}})))});
      if(!saved.ok)throw new Error((await saved.json().catch(()=>null))?.message||"Review findings could not be saved");
    }
    return projectId;
  };
  const runReview=async()=>{
    if(!identity){connect();return;}
    if(contract.trim().length<20){toast.error("Load a processed document or paste contract text first.");return;}
    setReviewing(true);setReviewError("");resetResults();
    try{
      const documentId=selectedDocument||await createPastedSource();
      const response=await fetch("/api/legal-ai",{method:"POST",headers:{Authorization:"Bearer "+identity.access_token,"content-type":"application/json"},body:JSON.stringify({action:"review",organization_id:identity.organization_id,text:contract,playbook:reviewInstructions.split("\n").map(line=>line.trim()).filter(Boolean)})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||"Review failed");
      const next=(data.findings||[]) as ReviewFinding[];setFindings(next);
      const projectId=await persistReview(documentId,{...data,findings:next});setReviewProjectId(projectId);await loadHistory();const saved=await workspace<Array<{id:string;title:string;status:string}>>(identity,`review_findings?select=id,title,status&review_project_id=eq.${projectId}`);setFindings(next.map(f=>({...f,id:saved.find(r=>r.title===f.title)?.id,status:"open"})));
      toast.success("Contract review saved",{description:`${next.length} text-supported findings were persisted for lawyer review.`});
    }catch(error){setReviewError(error instanceof Error?error.message:"Review failed")}finally{setReviewing(false)}
  };
  const exportReview=()=>{
    if(!reviewProjectId)return;
    const payload={review_project_id:reviewProjectId,document:selectedDocument||loadedTitle,exported_at:new Date().toISOString(),lawyer_verification_required:true,findings};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}));
    const anchor=document.createElement("a");anchor.href=url;anchor.download=`legal-eye-review-${reviewProjectId}.json`;document.body.appendChild(anchor);anchor.click();anchor.remove();URL.revokeObjectURL(url);toast.success("Review exported");
  };
  return <div className="view-pad"><Header title="Review" meta="Review an agreement against its text and your instructions." action={<div className="row"><Button variant="outline" onClick={exportWord} disabled={!findings.length}>Export Word</Button><Button variant="outline" onClick={exportReview} disabled={!reviewProjectId}>JSON</Button><Button onClick={runReview} disabled={reviewing||contract.trim().length<20}><Sparkles/> {reviewing?"Reviewing…":"Run AI review"}</Button></div>}/>
    <div className="review-source-picker"><label><span>Saved reviews</span><select aria-label="Saved reviews" disabled={reviewing} value={reviewProjectId||""} onChange={e=>{if(e.target.value)void openReview(e.target.value)}}><option value="">New review</option>{history.map(h=><option key={h.id} value={h.id}>{documents.find(d=>d.id===h.document_id)?.title||"Contract review"} · {new Date(h.created_at).toLocaleDateString()}</option>)}</select></label><label><span>Source document</span><select disabled={reviewing} value={selectedDocument} onChange={event=>void loadDocument(event.target.value)}><option value="">Paste contract text</option>{documents.map(doc=><option value={doc.id} key={doc.id}>{doc.title} · {doc.status}</option>)}</select></label>{selectedDocument?<ToneBadge tone={contract?"green":"amber"}>{contract?"Source loaded":"Processing required"}</ToneBadge>:<ToneBadge>Private pasted source</ToneBadge>}</div>
    <div className="review-summary">{[["Document",loadedTitle],["Playbook","Core legal review"],["Findings",String(findings.length)],["Saved",reviewProjectId?"Yes":"Not yet"]].map(x=><div key={x[0]}><span>{x[0]}</span><b>{x[1]}</b></div>)}</div>
    {reviewError && <div className="inline-error" role="alert">{reviewError}</div>}
    <label><span>Review instructions</span><Textarea aria-label="Review instructions" disabled={reviewing} value={reviewInstructions} maxLength={2000} onChange={e=>setReviewInstructions(e.target.value)} /></label>
    <Textarea disabled={reviewing} value={contract} onChange={event=>{setContract(event.target.value);if(selectedDocument){setSelectedDocument("");setLoadedTitle("Pasted agreement text")}resetResults()}} placeholder="Paste the agreement text, or select a processed vault document above..." aria-label="Contract text for review"/>
    <div className="findings">{findings.length?findings.map((finding,index)=><article key={`${finding.title}-${index}`}><i className={finding.risk}/><span><ToneBadge tone={finding.risk==="high"?"red":finding.risk==="low"?"green":finding.risk==="info"?"blue":"amber"}>{finding.risk[0].toUpperCase()+finding.risk.slice(1)}</ToneBadge><h3>{finding.title}</h3><p>{finding.whyItMatters}</p>{finding.originalText?<blockquote>{finding.originalText}</blockquote>:null}{finding.suggestedText?<div className="suggested-text"><small>Suggested lawyer-review wording</small><p>{finding.suggestedText}</p></div>:null}<small>{finding.clauseRef||"Contract text"} · {finding.status||"open"}</small>{finding.id&&<div className="row"><Button variant="outline" size="sm" onClick={()=>void decide(finding,"accepted")}>Accept finding</Button><Button variant="ghost" size="sm" onClick={()=>void decide(finding,"dismissed")}>Dismiss</Button><Button variant="ghost" size="sm" onClick={()=>void decide(finding,"open")}>Reopen</Button></div>}</span></article>):<div className="empty-live"><ClipboardCheck/><h2>No findings yet</h2><p>Select a processed private document or paste agreement text, then run the review.</p></div>}</div>
  </div>;
}

function LegalEye() {
  const [booted,setBooted]=useState(false);
  const [showPassword,setShowPassword]=useState(false);
  const editorDirty=useRef(false);
  const [view,setView]=useState<View>("ask"), [command,setCommand]=useState(false), [count,setCount]=useState(0), [documentCount,setDocumentCount]=useState(0), [liveDocuments,setLiveDocuments]=useState<CorpusDocument[]>([]),[corpusStats,setCorpusStats]=useState<CorpusStats>({TZ:0,UK:0,EU:0,searchable:null}),[vaultDocuments,setVaultDocuments]=useState<VaultDocument[]>([]);
  const [researchSession,setResearchSession]=useState<string|null>(null),[jurisdictions,setJurisdictions]=useState<string[]>(["TZ"]),[privateContext,setPrivateContext]=useState(true),[navOpen,setNavOpen]=useState(false),[commandQuery,setCommandQuery]=useState(""),[theme,setTheme]=useState("light"),[matterId,setMatterId]=useState<string|null>(null),[matters,setMatters]=useState<Array<{id:string;name:string}>>([]);
  const [researchQuery,setResearchQuery]=useState(""),[researchRun,setResearchRun]=useState(0);
  const [authOpen,setAuthOpen]=useState(false), [authMode,setAuthMode]=useState<"signin"|"signup"|"verify"|"workspace">("signin"),[email,setEmail]=useState(""), [password,setPassword]=useState(""),[firmName,setFirmName]=useState(""),[pendingSession,setPendingSession]=useState<WorkspaceIdentity|null>(null),[authError,setAuthError]=useState(""),[authBusy,setAuthBusy]=useState(false), [identity,setIdentity]=useState<WorkspaceIdentity|null>(null);
  const [sidebarRecent,setSidebarRecent]=useState<Array<{id:string;title:string}>>([]);
  const [vaultLoading,setVaultLoading]=useState(true),[vaultError,setVaultError]=useState("");
  const activeIdentity=useRef(identity);activeIdentity.current=identity;
  const [authFields,setAuthFields]=useState<AuthFields>({});
  const [pendingInvite,setPendingInvite]=useState("");
  const [availableFirms,setAvailableFirms]=useState<Array<{organization_id:string;role:string;organizations:{name:string}|null}>>([]);
  useEffect(()=>{if(!authOpen||!identity){setAvailableFirms([]);return;}let cancelled=false;void fetch(SUPABASE_URL+`/rest/v1/organization_members?select=role,organization_id,organizations(name)&user_id=eq.${identity.user.id}&is_active=is.true`,{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token}}).then(async r=>{if(!r.ok)throw new Error("Could not load firm workspaces");const firms=await r.json();if(!cancelled)setAvailableFirms(firms);}).catch(e=>{if(!cancelled)setAuthError(e.message)});return()=>{cancelled=true}},[authOpen,identity]);
  const refreshVault=async(current=identity)=>{
    if(!current){setVaultDocuments([]);setVaultLoading(false);return;}
    setVaultLoading(true);setVaultError("");
    try{
      const response=await fetch(SUPABASE_URL+"/rest/v1/documents?select=id,title,file_name,status,created_at,size_bytes&organization_id=eq."+current.organization_id+"&order=created_at.desc&limit=500",{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+current.access_token}});
      if(!response.ok)throw new Error("Your private documents could not be loaded. Check your connection and retry.");
      const rows=await response.json();if(activeIdentity.current?.organization_id===current.organization_id)setVaultDocuments(rows);
    }catch(e){if(activeIdentity.current?.organization_id===current.organization_id)setVaultError(e instanceof Error?e.message:"Vault unavailable");}
    finally{if(activeIdentity.current?.organization_id===current.organization_id)setVaultLoading(false);}
  };
  const connectSession=async(data:{access_token:string;refresh_token?:string;expires_at?:number;user:{id:string;email?:string}},membership:{organization_id:string;role:string})=>{
    const next={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at,user:data.user,role:membership.role,organization_id:membership.organization_id};track("locke_auth_succeeded",{stage:"workspace"});
    safeSessionStorage.setItem("legal-eye-session",JSON.stringify(next));safeSessionStorage.removeItem("locke-pending-firm");setPendingSession(null);setMatters([]);setMatterId(null);setVaultDocuments([]);setIdentity(next);setPassword("");setAuthOpen(false);await refreshVault(next);if(researchQuery.trim()){setResearchRun(x=>x+1);setView("research")}toast.success("Workspace connected");
  };
  const acceptInvite=async(data:{access_token:string;refresh_token?:string;expires_at?:number;user:{id:string;email?:string}})=>{
    const response=await authRequest(SUPABASE_URL+"/rest/v1/rpc/accept_workspace_invite",{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+data.access_token,"content-type":"application/json"},body:JSON.stringify({p_token:pendingInvite})});
    const org=await response.json();if(!response.ok)throw new Error(org?.message||"Invitation could not be accepted");
    const membership=await authRequest(SUPABASE_URL+`/rest/v1/organization_members?select=role,organization_id&organization_id=eq.${org}&user_id=eq.${data.user.id}&is_active=is.true`,{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+data.access_token}});
    const memberships=membership.ok?await membership.json():[];
    if(!memberships[0])throw new Error("Invitation accepted, but membership could not be loaded. Retry to reconnect.");
    safeSessionStorage.removeItem("locke-pending-invite");setPendingInvite("");setMatterId(null);setMatters([]);
    await connectSession(data,memberships[0]);
  };
  const signUp=async()=>{
    if(authBusy)return;
    const fields=validateAuthFields({email,password,signup:true,firm:firmName,requireFirm:!pendingInvite});setAuthFields(fields);setAuthError("");if(Object.keys(fields).length)return;
    setAuthBusy(true);setAuthError("");
    try{
      const response=await authRequest(SUPABASE_URL+`/auth/v1/signup?redirect_to=${encodeURIComponent(appOrigin)}`,{method:"POST",headers:{apikey:SUPABASE_KEY,"content-type":"application/json"},body:JSON.stringify({email:email.trim(),password})});
      const data=await response.json();if(!response.ok)throw new Error(authErrorMessage(data,response.status));
      safeSessionStorage.setItem("locke-pending-firm",firmName.trim());setPassword("");setAuthMode("verify");
    }catch(error){setAuthError(error instanceof TypeError?authErrorMessage(error):error instanceof Error?error.message:authErrorMessage(error))}finally{setAuthBusy(false)}
  };
  const resendConfirmation=async()=>{
    if(authBusy)return;
    const fields=validateAuthFields({email});setAuthFields(fields);setAuthError("");if(Object.keys(fields).length)return;
    setAuthBusy(true);
    try{
      const response=await authRequest(SUPABASE_URL+`/auth/v1/resend?redirect_to=${encodeURIComponent(appOrigin)}`,{method:"POST",headers:{apikey:SUPABASE_KEY,"content-type":"application/json"},body:JSON.stringify({type:"signup",email:email.trim()})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(authErrorMessage(data,response.status));
      toast.success("Check your email",{description:"If this account needs confirmation, a new link will arrive. Check your spam folder too."});
    }catch(error){setAuthError(error instanceof Error?error.message:authErrorMessage(error))}finally{setAuthBusy(false)}
  };
  const signIn=async()=>{
    if(authBusy)return;
    const fields=validateAuthFields({email,password});setAuthFields(fields);setAuthError("");if(Object.keys(fields).length)return;
    setAuthBusy(true);setAuthError("");
    try{
      const response=await authRequest(SUPABASE_URL+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:SUPABASE_KEY,"content-type":"application/json"},body:JSON.stringify({email:email.trim(),password})});
      const data=await response.json();
      if(!response.ok) throw new Error(authErrorMessage(data,response.status));
      const verified=await authRequest(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+data.access_token}});
      if(!verified.ok)throw new Error("Your account could not be checked. Please retry; your password has not been changed.");const user=await verified.json();
      if(!user?.email_confirmed_at||user?.is_anonymous)throw new Error("Confirm your email address before creating a firm workspace.");
      if(pendingInvite){await acceptInvite(data);return;}
      const membership=await authRequest(SUPABASE_URL+`/rest/v1/organization_members?select=role,organization_id&user_id=eq.${data.user.id}&is_active=is.true&limit=1`,{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+data.access_token}});
      if(!membership.ok)throw new Error("Your organization membership could not be checked. Please retry.");
      const memberships=await membership.json();
      if(!memberships[0]?.organization_id){setPendingSession(data);setFirmName(safeSessionStorage.getItem("locke-pending-firm")||"");setPassword("");pendingFirmSlug.current="";setAuthMode("workspace");return;}
      await connectSession(data,memberships[0]);
    }catch(error){setAuthError(error instanceof TypeError?authErrorMessage(error):error instanceof Error?error.message:authErrorMessage(error))}finally{setAuthBusy(false)}
  };
  const pendingFirmSlug=useRef("");
  const createFirm=async()=>{
    if(authBusy)return;
    if(!pendingSession||!firmName.trim()){setAuthError("Enter a firm or practice name.");return;}
    setAuthBusy(true);setAuthError("");
    try{
      const slug=pendingFirmSlug.current||(firmName.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,42)||"practice")+"-"+crypto.randomUUID().slice(0,8);
      pendingFirmSlug.current=slug;
      const response=await authRequest(SUPABASE_URL+"/rest/v1/rpc/create_organization_with_owner",{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+pendingSession.access_token,"content-type":"application/json"},body:JSON.stringify({p_name:firmName.trim(),p_slug:slug})});
      const organizationId=await response.json();if(!response.ok)throw new Error(organizationId?.message||"Firm workspace could not be created");
      const check=await authRequest(SUPABASE_URL+`/rest/v1/organization_members?select=role,organization_id&user_id=eq.${pendingSession.user.id}&organization_id=eq.${organizationId}&is_active=is.true`,{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+pendingSession.access_token}});
      const memberships=check.ok?await check.json():[];
      if(!memberships[0])throw new Error("Workspace created, but access could not be verified. Retry to reconnect safely.");
      pendingFirmSlug.current="";
      await connectSession(pendingSession,memberships[0]);
    }catch(error){setAuthError(error instanceof Error?error.message:"Firm workspace could not be created")}finally{setAuthBusy(false)}
  };
  const signOut=()=>{const token=identity?.access_token;safeSessionStorage.removeItem("legal-eye-session");setIdentity(null);setPendingSession(null);setVaultDocuments([]);setMatters([]);setMatterId(null);setPassword("");setAuthMode("signin");setAuthOpen(false);if(token)void fetch(SUPABASE_URL+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+token}}).catch(()=>undefined);toast("Signed out")};
  useEffect(()=>{const fragment=new URLSearchParams(window.location.hash.replace(/^#/,""));const invite=fragment.get("invite")||safeSessionStorage.getItem("locke-pending-invite");if(invite&&/^[0-9a-f-]{36}$/i.test(invite)){setPendingInvite(invite);safeSessionStorage.setItem("locke-pending-invite",invite);setAuthOpen(true);if(fragment.has("invite"))window.history.replaceState(null,"",window.location.pathname+window.location.search);}const callback=readAuthCallback(window.location.hash,window.location.search);if(callback?.kind==="recovery"){window.location.replace("/reset-password"+window.location.hash);return;}if(callback){track("locke_email_callback",{outcome:callback.kind==="error"?"expired":"verified"});window.history.replaceState(null,"",window.location.pathname+window.location.search);setAuthOpen(true);if(callback.kind==="error")setAuthError(callback.message);else toast.success("Email confirmed. Sign in to continue.");}if(new URLSearchParams(window.location.search).get("signin")==="1")setAuthOpen(true)},[]);
  useEffect(()=>{try{const saved=safeSessionStorage.getItem("legal-eye-session");const parsed=saved?JSON.parse(saved):null;if(parsed?.organization_id)setIdentity(parsed)}catch{safeSessionStorage.removeItem("legal-eye-session")}},[]);
  useEffect(()=>{if(!identity?.refresh_token)return;const session=identity;let cancelled=false;const renew=async()=>{try{const r=await fetch(SUPABASE_URL+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:SUPABASE_KEY,"content-type":"application/json"},body:JSON.stringify({refresh_token:session.refresh_token})});const data=await r.json();if(cancelled)return;if(!r.ok){if(r.status===400||r.status===401){safeSessionStorage.removeItem("legal-eye-session");setIdentity(null);toast.error("Your session expired. Sign in again.");}return;}const next={...session,access_token:data.access_token,refresh_token:data.refresh_token,expires_at:data.expires_at};safeSessionStorage.setItem("legal-eye-session",JSON.stringify(next));setIdentity(next);}catch{toast.error("Session refresh failed. Check your connection.");}};const delay=Math.max(1000,((session.expires_at||Date.now()/1000+300)-Date.now()/1000-60)*1000);const timer=window.setTimeout(()=>void renew(),delay);return()=>{cancelled=true;window.clearTimeout(timer)}},[identity]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"){e.preventDefault();setCommand(x=>!x)}};document.addEventListener("keydown",key);const selected=new URLSearchParams(window.location.search).get("view")||(safeSessionStorage.getItem("locke-trial-intent")==="1"?"trial":null);if(billingVisible&&selected==="billing")setView("settings");else if((billingVisible&&selected==="trial")||allNav.some(n=>n[0]===selected))setView(selected as View);const session=new URLSearchParams(window.location.search).get("research");if(session&&/^[0-9a-f-]{36}$/.test(session)){setResearchSession(session);setView("research")}const t=safeLocalStorage.getItem("legal-eye-theme-v3")==="dark"?"dark":"light";setTheme(t);document.documentElement.dataset.theme=t;setBooted(true);return()=>document.removeEventListener("keydown",key)},[]);
  useEffect(()=>{let cancelled=false;void fetch('/api/corpus-overview').then(async r=>{if(!r.ok)return;const d=await r.json();if(cancelled)return;setCount(d.sources);setDocumentCount(d.documents);setCorpusStats({TZ:d.jurisdictions?.TZ||0,UK:d.jurisdictions?.UK||0,EU:d.jurisdictions?.EU||0,searchable:d.chunks});setLiveDocuments(d.latest||[])}).catch(()=>undefined);return()=>{cancelled=true}},[identity]);
  useEffect(()=>{if(!identity){setMatters([]);return}fetch(SUPABASE_URL+"/rest/v1/matters?select=id,name&organization_id=eq."+identity.organization_id+"&order=name",{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+identity.access_token}}).then(async r=>{if(r.ok)setMatters(await r.json())}).catch(()=>undefined)},[identity,view]);

  useEffect(()=>{void refreshVault();},[identity]);

  useEffect(()=>{let active=true;if(!identity){setSidebarRecent([]);return;}void workspace<Array<{id:string;title:string}>>(identity,`research_sessions?select=id,title&organization_id=eq.${identity.organization_id}&order=updated_at.desc&limit=3`).then(rows=>{if(active)setSidebarRecent(rows)}).catch(()=>{if(active)setSidebarRecent([])});return()=>{active=false}},[identity,view,researchSession]);
  const title=useMemo(()=>view==="trial"?"Free trial":allNav.find(x=>x[0]===view)?.[1]||"Research",[view]), go=(v:View)=>{if(view==="draft"&&v!=="draft"&&editorDirty.current&&!window.confirm("Leave the editor and discard unsaved changes? Save a version first to keep your work."))return;track("locke_tool_opened",{tool:v});setView(v);setCommand(false);setNavOpen(false);const url=new URL(window.location.href);url.searchParams.set("view",v);if(v!=="research")url.searchParams.delete("research");window.history.replaceState(null,"",url)};
  const connect=()=>setAuthOpen(true);
  const changeTheme=(next:"light"|"dark")=>{setTheme(next);document.documentElement.dataset.theme=next;safeLocalStorage.setItem("legal-eye-theme-v3",next)};
  const connectForTrial=()=>{safeSessionStorage.setItem("locke-trial-intent","1");setAuthMode("signup");setAuthOpen(true)};
  const rememberSession=(id:string)=>{setResearchSession(id);const u=new URL(window.location.href);u.searchParams.set("research",id);u.searchParams.set("view","research");window.history.replaceState({},"",u)};
  const ask=(question:string)=>{if(question.trim().length<3)return;setResearchSession(null);setResearchQuery(question);if(!identity){connect();return;}setResearchRun(x=>x+1);go("research")};
  const content=view==="research"?<ResearchLive key={researchRun} identity={identity} connect={connect} initialQuery={researchQuery} autoRun={researchRun} sessionId={researchSession} onSession={rememberSession} onScope={setMatterId} jurisdictions={jurisdictions} setJurisdictions={setJurisdictions} matterId={matterId} privateContext={privateContext}/>:view==="ask"?<ResearchHome identity={identity} navigate={v=>go(v as View)} go={ask} openSession={id=>{rememberSession(id);go("research")}} jurisdictions={jurisdictions} setJurisdictions={setJurisdictions} privateContext={privateContext} setPrivateContext={setPrivateContext}/>:view==="draft"?<EditorLive identity={identity} connect={connect} onDirtyChange={value=>{editorDirty.current=value}}/>:view==="tables"?<TablesLive identity={identity} connect={connect} documents={vaultDocuments}/>:view==="agent"?<AgentLive identity={identity} connect={connect} documents={vaultDocuments}/>:view==="skills"?<SkillsLive identity={identity} connect={connect} documents={vaultDocuments}/>:view==="lists"?<ListsLive identity={identity} connect={connect} documents={vaultDocuments}/>:view==="monitor"?<MonitorsLive identity={identity} connect={connect} documents={liveDocuments} stats={corpusStats} total={documentCount}/>:view==="workflows"?<WorkflowsLive key={identity?.organization_id||"guest"} identity={identity} connect={connect} documents={vaultDocuments}/>:view==="matters"?<MattersLive identity={identity} connect={connect} onOpen={matter=>{setMatters(rows=>rows.some(row=>row.id===matter.id)?rows:[...rows,matter]);setResearchSession(null);setResearchQuery("");setResearchRun(run=>run+1);setMatterId(matter.id);go("research")}}/>:view==="vault"?<VaultView loading={vaultLoading} error={vaultError} identity={identity} documents={vaultDocuments} connect={connect} refresh={()=>void refreshVault()}/>:view==="portal"?<PortalHostPro identity={identity} connect={connect} documents={vaultDocuments}/>:view==="consultations"?<LockeConsultations key={identity?.organization_id||"guest"} identity={identity} connect={connect}/>:view==="settings"?<LockeSettings key={identity?`${identity.user.id}:${identity.organization_id}`:"guest"} identity={identity} connect={connect} account={connect} theme={theme==="dark"?"dark":"light"} setTheme={changeTheme} billingVisible={billingVisible}/>:view==="trial"?<LockeBilling key={`${view}:${identity?.user.id||"guest"}:${identity?.organization_id||""}`} identity={identity} connect={connectForTrial} trialOnly continueToWorkspace={()=>{safeSessionStorage.removeItem("locke-trial-intent");go("ask")}}/>:view==="trust"?<TrustLive identity={identity} connect={connect}/>:<ReviewView identity={identity} connect={connect} documents={vaultDocuments} refresh={()=>void refreshVault()}/>;
  if(!booted)return <div className="workspace-boot" role="status"><b className="locke-wordmark">LOCKE</b><span>Opening your workspace…</span></div>;
  return <div className={"legal-app view-"+view}>
    <aside className="workspace-sidebar" aria-label="LOCKE workspace navigation">
      <div className="sidebar-top"><button className="sidebar-brand" onClick={()=>go("ask")} aria-label="LOCKE home"><b>LOCKE</b></button><button aria-label="Search workspace tools" onClick={()=>setCommand(true)}><Search size={16}/></button></div>
      <button className="sidebar-new" onClick={()=>go("ask")}><Plus size={17}/><span>New thread</span></button>
      <div className="sidebar-scroll">
        <section className="sidebar-service-group">{([["agent","Agents",Bot],["vault","Vaults",FolderLock]] as const).map(([id,label,Icon])=><button key={id} aria-current={view===id?"page":undefined} onClick={()=>go(id)}><Icon size={16}/><span>{label}</span></button>)}
          <details className="sidebar-more" open={!["ask","research","agent","vault","review","tables","workflows","matters"].includes(view)}><summary><MoreHorizontal size={16}/><span>More</span></summary><div className="sidebar-service-group">{allNav.filter(([id])=>["research","draft","lists","skills","monitor","portal","trust","consultations"].includes(id)).map(([id,label,Icon])=><button key={id} aria-current={view===id?"page":undefined} onClick={()=>go(id)}><Icon size={16}/><span>{label}</span></button>)}</div></details>
        </section>
        <section className="sidebar-service-group"><small>Apps</small>{([["review","Contract review",ClipboardCheck],["tables","Review tables",Table2],["workflows","Workflows",Workflow]] as const).map(([id,label,Icon])=><button key={id} aria-current={view===id?"page":undefined} onClick={()=>go(id)}><Icon size={16}/><span>{label}</span></button>)}</section>
        <section className="sidebar-service-group sidebar-recent"><small>Recents</small>{sidebarRecent.map(r=><button key={r.id} title={r.title} onClick={()=>{rememberSession(r.id);go("research")}}><i/><span>{r.title}</span></button>)}<button onClick={()=>go("research")}><Clock3 size={16}/><span>View history</span></button></section>
        <section className="sidebar-service-group sidebar-recent"><small>Spaces</small>{matters.slice(0,3).map((m,i)=><button key={m.id} title={m.name} onClick={()=>{setResearchSession(null);setResearchQuery("");setResearchRun(run=>run+1);setMatterId(m.id);go("research")}}><span className="sidebar-avatar">{m.name.slice(0,1).toUpperCase()}</span><span>{m.name}</span></button>)}<button onClick={()=>go("matters")} aria-current={view==="matters"?"page":undefined}><BriefcaseBusiness size={16}/><span>View matters</span></button></section>
      </div>
      <button className="sidebar-account" aria-current={view==="settings"?"page":undefined} onClick={()=>go("settings")}><Settings size={16}/><span>Settings</span></button>
      <a href="/connections" className="sidebar-account">Connection setup ↗</a><div className="sidebar-integrations"><a href="/office/word"><FilePenLine size={16}/><span>Word</span><ArrowUpRight size={12}/></a><a href="/office/outlook"><MessageSquareText size={16}/><span>Outlook</span><ArrowUpRight size={12}/></a></div>
      <button className="sidebar-account" onClick={()=>setAuthOpen(true)}><span className="sidebar-avatar">{identity?.user.email?.slice(0,1).toUpperCase()||"L"}</span><span><b>{identity?"Account":"Sign in"}</b><small>{identity?.user.email||"Secure workspace"}</small></span></button>
    </aside>
    <div className="workspace-stage">
      <header className="workspace-header"><button className="workspace-brand workspace-brand-mobile" onClick={()=>go("ask")} aria-label="LOCKE home"><b className="locke-wordmark">LOCKE</b></button><div className="workspace-head-title"><span>Workspace</span><ChevronRight size={14}/><b>{title}</b></div><div className="workspace-header-actions"><button className="workspace-search" aria-label="Find a tool" onClick={()=>setCommand(true)}><Search size={16}/><span>Jump to a tool</span><kbd>⌘ K</kbd></button><button aria-label={theme==="dark"?"Use light mode":"Use dark mode"} onClick={()=>changeTheme(theme==="dark"?"light":"dark")}>{theme==="dark"?<Sun size={18}/>:<Moon size={18}/>}</button><Button variant="outline" className="account-button" onClick={()=>setAuthOpen(true)}>{identity?"Account":"Sign in"}</Button><button className="mobile-menu" aria-label="Open navigation" onClick={()=>setNavOpen(!navOpen)}><Menu/></button></div></header>
      {view==="research"&&<div className="workspace-context"><span>Research scope</span>{view==="research"&&<label><BriefcaseBusiness size={15}/><select aria-label="Research matter" value={matterId||""} onChange={e=>{setMatterId(e.target.value||null);setResearchSession(null);setResearchQuery("");setResearchRun(run=>run+1);const url=new URL(window.location.href);url.searchParams.delete("research");window.history.replaceState(null,"",url)}}><option value="">All workspace matters</option>{matters.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>}</div>}
      <main key={identity?`${identity.user.id}:${identity.organization_id}`:"signed-out"} className="workspace-main">{content}</main>
      <footer className="workspace-footer"><span><i/> {corpusStats.searchable===null?(identity?"Corpus status unavailable":"Sign in to view corpus coverage"):`${corpusStats.searchable.toLocaleString()} source passages`}</span><span>{corpusStats.searchable!==null?`${documentCount.toLocaleString()} legal records`:"Coverage varies by jurisdiction"}</span><span>LOCKE · Legal intelligence.</span></footer>
    </div>
    {navOpen&&<div className="workspace-menu"><div className="pane-heading"><h2>Workspace</h2><button aria-label="Close navigation" onClick={()=>setNavOpen(false)}><X/></button></div>{allNav.map(([id,label,Icon])=><button key={id} aria-current={view===id?"page":undefined} onClick={()=>go(id)}><Icon size={18}/>{label}<ChevronRight size={14}/></button>)}<a href="/office/word">Word add-in <ArrowUpRight size={14}/></a><a href="/office/outlook">Outlook add-in <ArrowUpRight size={14}/></a></div>}
    <nav className="mobile-bottom-nav" aria-label="Mobile navigation">{[["ask","Assistant",MessageSquareText],["research","History",Clock3],["vault","Files",Files],["matters","Matters",BriefcaseBusiness]].map(([id,label,Icon])=>{const I=Icon as typeof Search;return <button key={String(id)} aria-current={view===id?"page":undefined} onClick={()=>go(id as View)}><I size={19}/>{String(label)}</button>})}</nav>
    <Dialog open={command} onOpenChange={setCommand}><DialogContent className="command-dialog"><DialogHeader><DialogTitle>Find a tool</DialogTitle><DialogDescription>Open a LOCKE tool.</DialogDescription></DialogHeader><div className="command-search"><Search/><Input aria-label="Search tools" autoFocus placeholder="Search tools…" value={commandQuery} onChange={e=>setCommandQuery(e.target.value)}/></div><div className="command-list">{allNav.filter(([,label])=>label.toLowerCase().includes(commandQuery.toLowerCase())).map(([id,label,Icon])=><button key={id} onClick={()=>go(id)}><Icon/><span>{label}</span><kbd>↵</kbd></button>)}</div></DialogContent></Dialog>
    <LockeAssistant identity={identity} view={view} matterId={matterId} matters={matters} documents={vaultDocuments} connect={connect} navigate={v=>go(v as View)}/>
    <Dialog open={authOpen} onOpenChange={setAuthOpen}><DialogContent><DialogHeader><DialogTitle>{identity?"Your workspace":authMode==="signup"?"Create your LOCKE account":authMode==="verify"?"Check your email":authMode==="workspace"?"Create your firm workspace":"Sign in to LOCKE"}</DialogTitle><DialogDescription>{identity?"Your private organization workspace is active in this browser tab.":authMode==="verify"?"Confirm your email using the link we sent, then return here and sign in.":authMode==="workspace"?"Your account is verified. Give your private workspace a name to begin.":authMode==="signup"?"Register with your work email. Your firm’s documents will remain in its own private workspace.":"Use your firm account or create a new practice workspace."}</DialogDescription></DialogHeader>{authError&&<div className="inline-error" role="alert">{authError}</div>}{identity?<><div className="auth-session"><ShieldCheck/><div><b>{identity.user.email}</b><span>{identity.role} · private organization workspace</span></div><Button variant="outline" onClick={signOut}>Sign out</Button></div>{availableFirms.length>1&&<label className="auth-form">Firm workspace<select aria-label="Firm workspace" value={identity.organization_id} onChange={e=>{const firm=availableFirms.find(f=>f.organization_id===e.target.value);if(firm)void connectSession(identity,firm).catch(error=>setAuthError(error.message))}}>{availableFirms.map(f=><option key={f.organization_id} value={f.organization_id}>{f.organizations?.name||"Firm workspace"} · {f.role}</option>)}</select></label>}{pendingInvite&&<Button disabled={authBusy} onClick={async()=>{setAuthBusy(true);setAuthError("");try{await acceptInvite(identity)}catch(e){setAuthError(e instanceof Error?e.message:"Invitation failed")}finally{setAuthBusy(false)}}}>Join invited firm workspace</Button>}</>:<div className="auth-form">{pendingInvite&&<p className="helper">Sign in or register with the email your firm invited. <button type="button" className="account-recovery-back" onClick={()=>{safeSessionStorage.removeItem("locke-pending-invite");setPendingInvite("");setAuthError("")}}>Dismiss invitation</button></p>}{authMode==="verify"?<><Button onClick={()=>{setAuthMode("signin");setAuthError("")}}>I’ve confirmed my email · sign in</Button><Button variant="outline" disabled={authBusy} onClick={()=>void resendConfirmation()}>{authBusy?"Sending…":"Resend confirmation email"}</Button></>:authMode==="workspace"?<><label>Firm or practice name<Input value={firmName} onChange={event=>{setFirmName(event.target.value);setAuthFields(f=>({...f,firm:undefined}))}} maxLength={120} autoComplete="organization" aria-invalid={!!authFields.firm} aria-describedby={authFields.firm?"auth-firm-error":undefined}/>{authFields.firm&&<span id="auth-firm-error" className="field-error" role="alert">{authFields.firm}</span>}</label><Button onClick={()=>void createFirm()} disabled={authBusy||!firmName.trim()}>{authBusy?"Creating workspace…":"Create private workspace"}</Button><Button variant="ghost" onClick={()=>{setPendingSession(null);pendingFirmSlug.current="";setAuthMode("signin")}}>Use another account</Button></>:<><label>Email<Input type="email" value={email} onChange={event=>{setEmail(event.target.value);setAuthFields(f=>({...f,email:undefined}));setAuthError("")}} autoComplete="username" aria-invalid={!!authFields.email} aria-describedby={authFields.email?"auth-email-error":undefined}/>{authFields.email&&<span id="auth-email-error" className="field-error" role="alert">{authFields.email}</span>}</label>{authMode==="signup"&&!pendingInvite&&<label>Firm or practice name<Input value={firmName} onChange={event=>{setFirmName(event.target.value);setAuthFields(f=>({...f,firm:undefined}))}} maxLength={120} autoComplete="organization" aria-invalid={!!authFields.firm} aria-describedby={authFields.firm?"auth-firm-error":undefined}/>{authFields.firm&&<span id="auth-firm-error" className="field-error" role="alert">{authFields.firm}</span>}</label>}<label>Password<Input type={showPassword?"text":"password"} value={password} onChange={event=>{setPassword(event.target.value);setAuthFields(f=>({...f,password:undefined}));setAuthError("")}} aria-invalid={!!authFields.password} aria-describedby="auth-password-help" onKeyDown={event=>event.key==="Enter"&&void (authMode==="signup"?signUp():signIn())} autoComplete={authMode==="signup"?"new-password":"current-password"} minLength={authMode==="signup"?12:undefined}/><button type="button" aria-pressed={showPassword} onClick={()=>setShowPassword(value=>!value)}>{showPassword?"Hide password":"Show password"}</button><span id="auth-password-help" className={authFields.password?"inline-error":"helper"} role={authFields.password?"alert":undefined}>{authFields.password||(authMode==="signup"?"Use a unique password with at least 12 characters.":"")}</span></label><Button onClick={()=>void (authMode==="signup"?signUp():signIn())} disabled={authBusy}>{authBusy?"Please wait…":authMode==="signup"?"Create account":"Sign in"}</Button>{authMode==="signin"&&<a className="account-recovery-back" href="/reset-password" onClick={()=>safeSessionStorage.setItem("locke-recovery-email",email.trim())}>Forgot password?</a>}{authMode==="signin"&&<Button variant="ghost" disabled={authBusy} onClick={()=>void resendConfirmation()}>Resend confirmation email</Button>}<Button variant="ghost" onClick={()=>{setAuthMode(authMode==="signup"?"signin":"signup");setAuthError("");setAuthFields({});setPassword("")}}>{authMode==="signup"?"Already have an account? Sign in":"New to LOCKE? Create an account"}</Button></>}</div>}</DialogContent></Dialog>
    <Toaster position="bottom-right" richColors/>
  </div>;
}
export default function Home(){return <LegalEye/>}
