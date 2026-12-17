import { Injectable } from "@nestjs/common";
import { extractRawText } from "mammoth";
import { UploadService } from "@/common/services/upload.service";

export class UnreadableEvaluationDocument extends Error {}

@Injectable()
export class DocumentExtractionService {
  constructor(private readonly uploads: UploadService) {}

  async extract(file: { url: string; name: string; type?: string }): Promise<{ name: string; type: string; content: string; truncated?: boolean }> {
    const data = await this.uploads.readDocument(file.url);
    const extension = file.name.split(".").pop()?.toLowerCase();
    let content: string;
    try {
      if (extension === "pdf") {
        // PDF.js loads native canvas bindings. A failure there must stay local
        // to this document, rather than prevent the API/evaluator from starting.
        const { PDFParse } = await import("pdf-parse");
        const parser = new PDFParse({ data: new Uint8Array(data) });
        try { content = (await parser.getText()).text; } finally { await parser.destroy(); }
      } else if (extension === "docx") content = (await extractRawText({ buffer: data })).value;
      else if (["txt", "csv", "md", "json"].includes(extension || "")) content = data.toString("utf8");
      else throw new UnreadableEvaluationDocument(`Cannot evaluate unsupported document: ${file.name}. Upload PDF, DOCX, or text.`);
    } catch (error) {
      if (error instanceof UnreadableEvaluationDocument) throw error;
      throw new UnreadableEvaluationDocument(`Could not extract text from ${file.name}`);
    }
    if (!content.trim()) throw new UnreadableEvaluationDocument(`Document contains no extractable text: ${file.name}`);
    return { name: file.name, type: file.type || extension || "document", content: content.slice(0, 40000),
      ...(content.length > 40000 ? { truncated: true } : {}) };
  }
}
