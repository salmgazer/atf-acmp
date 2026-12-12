"use client";

import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { Award, Trophy, Star, Medal, Download, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Certificate, CertificateTier } from "@/lib/api/hooks/use-certificates";

interface CertificateCardProps {
  certificate: Certificate;
  onDownload?: () => void;
  showActions?: boolean;
  downloading?: boolean;
  downloadDisabled?: boolean;
  className?: string;
}

const tierConfig: Record<CertificateTier, {
  label: string;
  icon: typeof Trophy;
  bgClass: string;
  textClass: string;
}> = {
  winner: {
    label: "Winner",
    icon: Trophy,
    bgClass: "bg-gradient-to-br from-yellow-50 to-amber-100 dark:from-yellow-950/30 dark:to-amber-900/30",
    textClass: "text-yellow-700 dark:text-yellow-400",
  },
  excellence: {
    label: "Excellence",
    icon: Star,
    bgClass: "bg-gradient-to-br from-purple-50 to-indigo-100 dark:from-purple-950/30 dark:to-indigo-900/30",
    textClass: "text-purple-700 dark:text-purple-400",
  },
  completion: {
    label: "Completion",
    icon: Medal,
    bgClass: "bg-gradient-to-br from-blue-50 to-cyan-100 dark:from-blue-950/30 dark:to-cyan-900/30",
    textClass: "text-blue-700 dark:text-blue-400",
  },
  participation: {
    label: "Participation",
    icon: Award,
    bgClass: "bg-gradient-to-br from-gray-50 to-slate-100 dark:from-gray-900/30 dark:to-slate-800/30",
    textClass: "text-gray-700 dark:text-gray-400",
  },
};

export function CertificateCard({
  certificate,
  onDownload,
  showActions = true,
  downloading = false,
  downloadDisabled = false,
  className,
}: CertificateCardProps) {
  const config = tierConfig[certificate.tier];
  const Icon = config.icon;

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-card p-4 shadow-sm sm:p-5",
        className
      )}
    >
      {/* Decorative corner ribbon for winners */}
      {certificate.tier === "winner" && (
        <div className="absolute -right-8 -top-8 h-24 w-24 rotate-45 bg-yellow-400/20" />
      )}

      <div className="relative">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className={cn("shrink-0 rounded-xl p-2", config.bgClass)}>
              <Icon className={cn("h-6 w-6", config.textClass)} />
            </div>
            <div>
              <p className={cn("text-sm font-medium", config.textClass)}>
                {config.label} Certificate
              </p>
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {certificate.certificateId}
              </p>
            </div>
          </div>
          {certificate.rank && (
            <div className="text-right">
              <p className="text-2xl font-bold">#{certificate.rank}</p>
              <p className="text-xs text-muted-foreground">Rank</p>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="mt-4 space-y-2">
          <h3 className="text-lg font-semibold">{certificate.participantName}</h3>
          {certificate.teamName && (
            <p className="text-sm text-muted-foreground">
              Team: {certificate.teamName}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {certificate.cohortName}
            {certificate.verticalName && ` - ${certificate.verticalName}`}
          </p>
        </div>

        {/* Score */}
        {certificate.finalScore !== undefined && (
          <div className="mt-4 flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Final Score:</span>
            <span className="font-semibold">{certificate.finalScore}</span>
          </div>
        )}

        {/* Actions */}
        {showActions && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
            <Button
              size="sm"
              variant="outline"
              onClick={onDownload}
              disabled={downloadDisabled}
              className="flex-1"
            >
              <Download className="mr-2 h-4 w-4" />
              {downloading ? "Downloading…" : "Download PDF"}
            </Button>
            {certificate.verificationUrl && (
              <Button
                size="sm"
                variant="ghost"
                asChild
              >
                <a
                  href={certificate.verificationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink aria-hidden className="h-4 w-4" /> Verify
                </a>
              </Button>
            )}
          </div>
        )}

        {/* Generated date */}
        {certificate.generatedAt && (
          <p className="mt-3 text-xs text-muted-foreground">
            Issued on <time dateTime={certificate.generatedAt}>{format(new Date(certificate.generatedAt), "d MMM yyyy")}</time>
          </p>
        )}
      </div>
    </div>
  );
}

export function CertificateTierBadge({ tier }: { tier: CertificateTier }) {
  const config = tierConfig[tier];
  const Icon = config.icon;

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
        config.bgClass,
        config.textClass
      )}
    >
      <Icon className="h-3 w-3" />
      {config.label}
    </span>
  );
}
