"use client";
import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
type Collection={collection:string;state:string;published_downloadable?:number;verified_indexed?:number;missing_ids?:string[]};
type Assessment={checked_at:string;scope:string;catalogue_complete:boolean;collections:Collection[]};
export function CorpusCoverage(){
 const [assessment,setAssessment]=useState<Assessment|null>(null),[index,setIndex]=useState<{asOf?:string;counts:Record<string,number>}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(signal?:AbortSignal){setBusy(true);try{const r=await fetch('/api/corpus-overview',{cache:'no-store',signal});if(!r.ok)throw new Error('Coverage check unavailable');const d=await r.json();setAssessment(d.assessment||null);setIndex({asOf:d.as_of,counts:d.jurisdictions||{}});setError('');}catch(e){if(!(e instanceof Error&&e.name==='AbortError'))setError(e instanceof Error?e.message:'Coverage check unavailable');}finally{if(!signal?.aborted)setBusy(false);}}
 useEffect(()=>{const c=new AbortController();void load(c.signal);return()=>c.abort();},[]);
 const reconciliationAge=assessment ? Math.floor((Date.now()-Date.parse(assessment.checked_at))/86_400_000) : 0;
 const indexedJurisdictions=Object.entries(index?.counts||{}).filter(([,count])=>count>0).sort(([left],[right])=>left.localeCompare(right));
 const names:Record<string,string>={TZ:'Tanzania',AU:'Australia',CA:'Canada',EU:'European Union',UK:'United Kingdom'};
 return <section className="coverage-panel"><h2>Legal-source coverage</h2><p>Catalogue reconciliation records which published source documents are indexed. Court coverage, amendment effect and legal currentness require separate verification.</p><Button variant="outline" disabled={busy} onClick={()=>void load()}>Refresh coverage</Button>
 {index&&<><h3>Search index</h3>{index.asOf&&<p>Base index published {new Date(index.asOf).toLocaleDateString()}</p>}
 <table><thead><tr><th>Jurisdiction</th><th>Indexed records</th></tr></thead><tbody>
 {indexedJurisdictions.map(([code,count])=><tr key={code}><td>{names[code]||code}</td><td>{count.toLocaleString()}</td></tr>)}
 </tbody></table><p>Coverage varies by jurisdiction and material. Record counts include different document types and editions.</p></>}
 {assessment?<><p><b>{assessment.catalogue_complete?'Catalogue reconciled at last check':'Declared catalogue has gaps'}</b> · Checked {new Date(assessment.checked_at).toLocaleString()}</p><p>{assessment.scope}</p>{reconciliationAge>30&&<p role="status">This reconciliation is {reconciliationAge} days old. New or amended publications may be missing from the index.</p>}<table><thead><tr><th>Collection</th><th>Published</th><th>Indexed</th><th>Missing</th></tr></thead><tbody>{assessment.collections.map(c=><tr key={c.collection}><td>{c.collection.replaceAll('_',' ')}</td><td>{c.published_downloadable??'Unknown'}</td><td>{c.verified_indexed??'Unknown'}</td><td>{c.state==='reconciled'?c.missing_ids?.length??0:'Check unavailable'}</td></tr>)}</tbody></table><p>These figures do not certify all-law coverage, OCR accuracy, or an authority's current good-law status.</p></>:<p>{busy?'Checking sources…':'No reconciled catalogue assessment is published yet.'}</p>}{error&&<p role="status">{error}</p>}</section>;
}
