"use client";

import { useState } from "react";
import { Award } from "lucide-react";
import { toast } from "sonner";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { CertificateCard } from "@/components/certificates";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { useMyCertificates } from "@/lib/api/hooks/use-certificates";
import { api } from "@/lib/api/client";

function CertificatesContent() {
  const { data: certificates, isLoading, isError, refetch } = useMyCertificates();
  const [downloading, setDownloading] = useState<string | null>(null);

  const download = async (certificateId: string) => {
    if (downloading) return;
    setDownloading(certificateId);
    try {
      const document = await api.get<Blob>(`/certificates/my/${certificateId}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(document);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = `${certificateId}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Could not download the certificate. Try again.");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <ParticipantLayout>
      <div className="space-y-5 pb-6 sm:space-y-6">
        <ParticipantPageHeader title="My Certificates" description="Download and verify certificates issued through the Build Challenge." />
        {isLoading ? <ParticipantPageState loading title="Loading certificates…" />
          : isError ? <ParticipantPageState icon={Award} title="Could not load your certificates" retry={() => void refetch()} />
          : !certificates?.length ? <ParticipantPageState icon={Award} title="No certificates yet" description="Your Build Challenge certificates will appear here after ATF issues them." />
          : <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {certificates.map(certificate => (
              <CertificateCard
                key={certificate.id}
                certificate={certificate}
                downloading={downloading === certificate.certificateId}
                downloadDisabled={downloading !== null}
                onDownload={() => void download(certificate.certificateId)}
              />
            ))}
          </div>}
      </div>
    </ParticipantLayout>
  );
}

export default function ParticipantCertificatesPage() {
  return <ProtectedRoute portal="participant"><CertificatesContent /></ProtectedRoute>;
}
