import { DocumentExtractionService, UnreadableEvaluationDocument } from "./document-extraction.service";

jest.mock("pdf-parse", () => { throw new Error("Synthetic native canvas binding unavailable"); });

describe("Document parser failure isolation", () => {
  it("can start and extract text without loading native PDF dependencies", async () => {
    const service = new DocumentExtractionService({ readDocument: async () => Buffer.from("Synthetic proposal evidence") } as any);
    await expect(service.extract({ url: "synthetic", name: "evidence.txt" }))
      .resolves.toMatchObject({ content: "Synthetic proposal evidence", name: "evidence.txt" });
  });

  it("reports an unreadable PDF when its native dependency fails", async () => {
    const service = new DocumentExtractionService({ readDocument: async () => Buffer.from("synthetic") } as any);
    await expect(service.extract({ url: "synthetic", name: "evidence.pdf" })).rejects.toBeInstanceOf(UnreadableEvaluationDocument);
  });
});
