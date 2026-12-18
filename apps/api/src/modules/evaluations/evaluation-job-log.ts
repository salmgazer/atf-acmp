/** Keep operational failure evidence readable without exposing provider credentials. */
export function redactEvaluationLog(value?: string): string | undefined {
  if (!value) return value;
  return value
    .replace(/((?:[?&]|\b)(?:key|api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|secret|signature|x-amz-(?:signature|credential|security-token)|x-goog-(?:signature|credential))=)[^&\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/((?:authorization|api[_-]?key|private[_-]?key|password|secret|(?:access[_-]?|refresh[_-]?)?token)["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',}&\n]+/gi, "$1[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/((?:postgres(?:ql)?|mysql|rediss?|mongodb(?:\+srv)?):\/\/)[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(/\bAIza[A-Za-z0-9_-]{20,}/g, "[REDACTED]");
}
