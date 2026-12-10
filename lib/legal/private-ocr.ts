import type { getDocumentProxy } from 'unpdf';
export type OcrPage={page_number:number;content:string;ocr_confidence:number;ocr_requires_verification:true};
/** Workers cannot execute native canvas or Node worker-thread OCR.
 * Fail explicitly rather than marking an unread scanned PDF as imported.
 * The Vercel production branch retains the native implementation.
 */
export async function recognizeScannedPages(_pdf:Awaited<ReturnType<typeof getDocumentProxy>>,_pageNumbers:number[]):Promise<OcrPage[]>{
 throw new Error('Scanned-PDF OCR is temporarily unavailable on this hosting deployment. Upload a searchable PDF, DOCX, TXT or Markdown file. No document has been imported.');
}
