"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import Image from "next/image";
import { FormState, createInitialFormState } from "./types";
import { StepIndicator } from "./components/step-indicator";
import { PartnerStep } from "./components/partner-step";
import { OpportunityStep } from "./components/opportunity-step";
import { ScoringStep } from "./components/scoring-step";
import { ReviewStep } from "./components/review-step";
import { SuccessStep } from "./components/success-step";
import { ThemeToggle } from "./components/theme-toggle";
import { getSubmissionErrors } from "./submission-errors";

const STEPS = [
  { id: 1, name: "Organisation" },
  { id: 2, name: "Opportunity" },
  { id: 3, name: "Fit Questions" },
  { id: 4, name: "Review" },
];

export default function OnboardPartnerPage() {
  const [currentStep, setCurrentStep] = useState(1);
  const [formState, setFormState] = useState<FormState>(createInitialFormState);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitErrors, setSubmitErrors] = useState<string[]>([]);
  const [isSubmitted, setIsSubmitted] = useState(false);

  const contentRef = useRef<HTMLElement>(null);
  const previousStep = useRef(currentStep);

  useEffect(() => {
    if (previousStep.current === currentStep && !isSubmitted) return;
    previousStep.current = currentStep;
    window.scrollTo(0, 0);
    contentRef.current?.focus({ preventScroll: true });
  }, [currentStep, isSubmitted]);

  const updateOrg = useCallback((updates: Partial<FormState["org"]>) => {
    setFormState((prev) => ({
      ...prev,
      org: { ...prev.org, ...updates },
    }));
  }, []);

  const updateOpportunity = useCallback((index: number, updates: Partial<FormState["opportunities"][0]>) => {
    setFormState((prev) => {
      const opportunities = [...prev.opportunities];
      opportunities[index] = { ...opportunities[index], ...updates };
      return { ...prev, opportunities };
    });
  }, []);

  const addOpportunity = useCallback(() => {
    setFormState((prev) => {
      if (prev.opportunities.length >= 3) return prev;
      return {
        ...prev,
        opportunities: [
          ...prev.opportunities,
          {
            title: "",
            description: "",
            whatChanges: "",
            howMany: "",
            dataDescription: "",
            dataAccess: "",
            secondaryContact: { name: "", role: "", email: "", phone: "" },
            scoringAnswers: { q1: "", q2: "", q3: "", q4: "", q5: "", q6: "", q7: "", q8: "" },
          },
        ],
      };
    });
  }, []);

  const removeOpportunity = useCallback((index: number) => {
    setFormState((prev) => {
      if (prev.opportunities.length <= 1) return prev;
      return {
        ...prev,
        opportunities: prev.opportunities.filter((_, i) => i !== index),
      };
    });
  }, []);

  const setConsentGiven = useCallback((value: boolean) => {
    setFormState((prev) => ({ ...prev, consentGiven: value }));
  }, []);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setSubmitErrors([]);

    try {
      // Clean up the form data before submission
      const cleanedFormState = {
        ...formState,
        opportunities: formState.opportunities.map((opp) => {
          // Only include secondaryContact if at least one field has a value
          const hasSecondaryContact = opp.secondaryContact && (
            opp.secondaryContact.name?.trim() ||
            opp.secondaryContact.role?.trim() ||
            opp.secondaryContact.email?.trim() ||
            opp.secondaryContact.phone?.trim()
          );
          
          return {
            ...opp,
            secondaryContact: hasSecondaryContact ? {
              name: opp.secondaryContact?.name?.trim() || undefined,
              role: opp.secondaryContact?.role?.trim() || undefined,
              email: opp.secondaryContact?.email?.trim() || undefined,
              phone: opp.secondaryContact?.phone?.trim() || undefined,
            } : undefined,
          };
        }),
      };

      const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api";
      const response = await fetch(`${apiUrl}/public/organization-briefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cleanedFormState),
      });

      const result = await response.json();

      if (!response.ok) {
        setSubmitErrors(getSubmissionErrors(result.message));
        return;
      }

      if (result.duplicate) {
        setSubmitErrors(["This form has already been submitted."]);
        return;
      }

      setIsSubmitted(true);
    } catch {
      setSubmitErrors(["We couldn't submit your form. Please try again."]);
    } finally {
      setIsSubmitting(false);
    }
  };

  const goToStep = (step: number) => {
    if (step >= 1 && step <= 4) {
      setCurrentStep(step);
    }
  };

  if (isSubmitted) {
    return (
      <SuccessStep
        orgName={formState.org.orgName}
        opportunityCount={formState.opportunities.length}
        opportunityTitles={formState.opportunities.map((opp) => opp.title)}
      />
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-20 border-b bg-card">
        <div className="mx-auto max-w-4xl px-4 sm:px-6">
          <div className="flex items-center justify-between gap-3 py-3">
            <Image
              src="/logos/full/Full-color-logo.png"
              alt="African Technology Forum"
              width={180}
              height={48}
              className="h-9 w-auto dark:hidden"
              priority
            />
            <Image
              src="/logos/full/Bright-color-logo.png"
              alt="African Technology Forum"
              width={180}
              height={48}
              className="hidden h-9 w-auto dark:block"
              priority
            />
            <ThemeToggle />
          </div>
          <div className="border-t py-2.5">
            <StepIndicator steps={STEPS} currentStep={currentStep} onStepClick={goToStep} />
          </div>
        </div>
      </header>

      <main ref={contentRef} tabIndex={-1} className="mx-auto w-full max-w-4xl px-4 py-6 outline-none sm:px-6 sm:py-8">
        {currentStep === 1 && (
          <PartnerStep
            org={formState.org}
            updateOrg={updateOrg}
            onNext={() => setCurrentStep(2)}
          />
        )}

        {currentStep === 2 && (
          <OpportunityStep
            opportunities={formState.opportunities}
            updateOpportunity={updateOpportunity}
            addOpportunity={addOpportunity}
            removeOpportunity={removeOpportunity}
            onNext={() => setCurrentStep(3)}
            onBack={() => setCurrentStep(1)}
          />
        )}

        {currentStep === 3 && (
          <ScoringStep
            opportunities={formState.opportunities}
            updateOpportunity={updateOpportunity}
            onNext={() => setCurrentStep(4)}
            onBack={() => setCurrentStep(2)}
          />
        )}

        {currentStep === 4 && (
          <ReviewStep
            formState={formState}
            consentGiven={formState.consentGiven}
            setConsentGiven={setConsentGiven}
            onSubmit={handleSubmit}
            onBack={() => setCurrentStep(3)}
            onEdit={goToStep}
            isSubmitting={isSubmitting}
            submitErrors={submitErrors}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-card mt-auto">
        <div className="mx-auto max-w-4xl px-4 py-6 text-center text-sm text-muted-foreground">
          <p>African Technology Forum © {new Date().getFullYear()}</p>
        </div>
      </footer>
    </div>
  );
}
