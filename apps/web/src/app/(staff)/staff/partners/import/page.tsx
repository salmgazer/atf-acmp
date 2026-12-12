"use client";

import { SubmissionImportPanel } from "@/components/partners/submission-import-panel";
import { useState, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StaffLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useBulkImportPartners,
  type BulkImportPartnerRow,
  type ImportResult,
} from "@/lib/api/hooks/use-organizations";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import {
  ArrowLeft,
  Upload,
  FileSpreadsheet,
  CheckCircle,
  XCircle,
  Loader2,
  Download,
  AlertCircle,
} from "lucide-react";

function parseCSV(text: string): BulkImportPartnerRow[] {
  const lines = text.trim().split("\n");
  if (lines.length < 2) return [];

  const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());
  const rows: BulkImportPartnerRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(",").map((v) => v.trim());
    if (values.length < 2) continue;

    const row: BulkImportPartnerRow = {
      name: "",
      email: "",
    };

    headers.forEach((header, idx) => {
      const value = values[idx] || "";
      switch (header) {
        case "name":
        case "organization":
        case "company":
          row.name = value;
          break;
        case "email":
          row.email = value;
          break;
        case "contact":
        case "contactperson":
        case "contact_person":
          row.contactPerson = value;
          break;
        case "phone":
        case "contactphone":
        case "contact_phone":
          row.contactPhone = value;
          break;
        case "country":
          row.country = value;
          break;
        case "industry":
          row.industry = value;
          break;
        case "website":
          row.website = value;
          break;
        case "description":
        case "desc":
        case "about":
          row.description = value;
          break;
        case "cohortid":
        case "cohort_id":
        case "cohort":
          row.cohortId = value;
          break;
      }
    });

    if (row.name && row.email) {
      rows.push(row);
    }
  }

  return rows;
}

function ImportPartnersContent() {
  const router = useRouter();
  const [mode, setMode] = useState<"partners" | "submissions">("partners");
  const [selectedCohortId, setSelectedCohortId] = useState("");
  const [csvText, setCsvText] = useState("");
  const [parsedRows, setParsedRows] = useState<BulkImportPartnerRow[]>([]);
  const [importResults, setImportResults] = useState<ImportResult[] | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const { data: cohortsData } = useCohorts({ limit: 100 });
  const cohorts = cohortsData?.data || [];
  
  const importMutation = useBulkImportPartners();

  const handleTextChange = (text: string) => {
    setCsvText(text);
    const rows = parseCSV(text);
    setParsedRows(rows);
    setImportResults(null);
  };

  const handleFileUpload = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      handleTextChange(text);
    };
    reader.readAsText(file);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file && (file.type === "text/csv" || file.name.endsWith(".csv"))) {
        handleFileUpload(file);
      }
    },
    [handleFileUpload]
  );

  const handleImport = async () => {
    if (parsedRows.length === 0 || !selectedCohortId) return;
    const result = await importMutation.mutateAsync({
      organizations: parsedRows,
      cohortId: selectedCohortId,
    });
    setImportResults(result.results);
  };

  const downloadTemplate = () => {
    const template = "name,email,contact_person,contact_phone,country,industry,website,description\nAcme Corp,contact@acme.com,John Doe,+1234567890,Ghana,Technology,https://acme.com,Leading tech company in Africa";
    const blob = new Blob([template], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "partners_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const successCount = importResults?.filter((r) => r.success).length || 0;
  const failureCount = importResults?.filter((r) => !r.success).length || 0;

  return (
    <StaffLayout>
      <div className="w-full space-y-6">
        {/* Header */}
        <div className="flex items-center gap-4">
          <Link
            href="/staff/partners"
            className="p-2 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="staff-page-title">Import Partners</h1>
            <p className="text-sm text-muted-foreground">
              Bulk import partners from CSV file or paste data directly
            </p>
          </div>
        </div>

        <div role="group" aria-label="Partner import mode" className="flex flex-wrap gap-2">
          <Button variant={mode === "partners" ? "default" : "outline"} onClick={() => setMode("partners")}>Partners only</Button>
          <Button variant={mode === "submissions" ? "default" : "outline"} onClick={() => setMode("submissions")}>Partners and briefs</Button>
        </div>
        {mode === "submissions" ? <SubmissionImportPanel /> : <>
        {/* Cohort Selection */}
        <div className="rounded-xl border border-border bg-card p-4">
          <Label className="text-foreground font-medium">Select Cohort *</Label>
          <p className="text-sm text-muted-foreground mb-3">
            All imported partners will be assigned to this cohort
          </p>
          <Select value={selectedCohortId} onValueChange={setSelectedCohortId}>
            <SelectTrigger className="w-full max-w-md">
              <SelectValue placeholder="Select a cohort" />
            </SelectTrigger>
            <SelectContent>
              {cohorts.map((cohort) => (
                <SelectItem key={cohort.id} value={cohort.id}>
                  {cohort.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Template Download */}
        <div className="rounded-xl border border-border bg-card p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-muted">
              <FileSpreadsheet className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="font-medium text-foreground">CSV Template</p>
              <p className="text-sm text-muted-foreground">
                Download template with required columns
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={downloadTemplate} className="gap-2">
            <Download className="h-4 w-4" />
            Download
          </Button>
        </div>

        {/* File Upload / Text Input */}
        <div className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`relative rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
              dragOver
                ? "border-primary bg-primary/5"
                : "border-border hover:border-muted-foreground/50"
            }`}
          >
            <input
              type="file"
              accept=".csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileUpload(file);
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
            <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
            <p className="font-medium text-foreground">
              Drag and drop your CSV file here
            </p>
            <p className="text-sm text-muted-foreground mt-1">
              or click to browse files
            </p>
          </div>

          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="bg-background px-4 text-muted-foreground">
                or paste CSV data
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-foreground">CSV Data</Label>
            <Textarea
              placeholder="name,email,contactPerson,country,industry&#10;Acme Corp,contact@acme.com,John Doe,Ghana,Technology"
              value={csvText}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={8}
              className="font-mono text-sm"
            />
          </div>
        </div>

        {/* Preview */}
        {parsedRows.length > 0 && !importResults && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-medium text-foreground">
                Preview ({parsedRows.length} partners)
              </h2>
              <Button
                onClick={handleImport}
                disabled={importMutation.isPending || !selectedCohortId}
                className="gap-2"
              >
                {importMutation.isPending && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                <Upload className="h-4 w-4" />
                Import All
              </Button>
            </div>

            <div role="region" aria-label="Partner import preview" tabIndex={0} className="staff-table-scroll rounded-xl border border-border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="text-left p-3 font-medium text-muted-foreground">Name</th>
                    <th className="text-left p-3 font-medium text-muted-foreground">Email</th>
                    <th className="text-left p-3 font-medium text-muted-foreground">Contact</th>
                    <th className="text-left p-3 font-medium text-muted-foreground">Country</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.slice(0, 10).map((row, idx) => (
                    <tr key={idx} className="border-t border-border/50">
                      <td className="p-3 text-foreground">{row.name}</td>
                      <td className="p-3 text-muted-foreground">{row.email}</td>
                      <td className="p-3 text-muted-foreground">{row.contactPerson || "—"}</td>
                      <td className="p-3 text-muted-foreground">{row.country || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {parsedRows.length > 10 && (
                <div className="p-3 text-center text-sm text-muted-foreground border-t border-border/50">
                  ... and {parsedRows.length - 10} more
                </div>
              )}
            </div>
          </div>
        )}

        {/* Results */}
        {importResults && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-medium text-foreground">Import Results</h2>
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5 text-sm text-emerald-600">
                  <CheckCircle className="h-4 w-4" />
                  {successCount} imported
                </span>
                {failureCount > 0 && (
                  <span className="flex items-center gap-1.5 text-sm text-red-600">
                    <XCircle className="h-4 w-4" />
                    {failureCount} failed
                  </span>
                )}
              </div>
            </div>

            {failureCount > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                <div className="flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 text-red-600 mt-0.5" />
                  <div>
                    <p className="font-medium text-red-800">Some imports failed</p>
                    <ul className="mt-2 space-y-1 text-sm text-red-700">
                      {importResults
                        .filter((r) => !r.success)
                        .map((r, idx) => (
                          <li key={idx}>
                            <strong>{r.name}</strong> ({r.email}): {r.error}
                          </li>
                        ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            <div className="flex gap-3">
              <Button
                variant="outline"
                onClick={() => {
                  setCsvText("");
                  setParsedRows([]);
                  setImportResults(null);
                }}
              >
                Import More
              </Button>
              <Link href="/staff/partners">
                <Button>View Partners</Button>
              </Link>
            </div>
          </div>
        )}
        </>}
      </div>
    </StaffLayout>
  );
}

export default function ImportPartnersPage() {
  return (
    <ProtectedRoute portal="staff">
      <ImportPartnersContent />
    </ProtectedRoute>
  );
}
