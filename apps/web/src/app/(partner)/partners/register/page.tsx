"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowRight, Loader2, CheckCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PhoneInput } from "@/components/ui/phone-input";
import { useRegisterPartner } from "@/lib/api/hooks/use-organizations";

const INDUSTRIES = [
  "Technology",
  "Finance & Banking",
  "Healthcare",
  "Agriculture",
  "Education",
  "Energy & Utilities",
  "Retail & E-commerce",
  "Manufacturing",
  "Transportation & Logistics",
  "Telecommunications",
  "Media & Entertainment",
  "Real Estate",
  "Government & Public Sector",
  "Non-profit & NGO",
  "Other",
];

const AFRICAN_COUNTRIES = [
  "Nigeria",
  "Kenya",
  "South Africa",
  "Ghana",
  "Egypt",
  "Rwanda",
  "Ethiopia",
  "Tanzania",
  "Uganda",
  "Morocco",
  "Senegal",
  "Cameroon",
  "Cote d'Ivoire",
  "Zimbabwe",
  "Zambia",
  "Botswana",
  "Mauritius",
  "Tunisia",
  "Algeria",
  "Namibia",
];

// Map country names to ISO codes for phone input
const COUNTRY_CODE_MAP: Record<string, string> = {
  Nigeria: "ng",
  Kenya: "ke",
  "South Africa": "za",
  Ghana: "gh",
  Egypt: "eg",
  Rwanda: "rw",
  Ethiopia: "et",
  Tanzania: "tz",
  Uganda: "ug",
  Morocco: "ma",
  Senegal: "sn",
  Cameroon: "cm",
  "Cote d'Ivoire": "ci",
  Zimbabwe: "zw",
  Zambia: "zm",
  Botswana: "bw",
  Mauritius: "mu",
  Tunisia: "tn",
  Algeria: "dz",
  Namibia: "na",
};

const getCountryCode = (country: string): string => COUNTRY_CODE_MAP[country] || "gh";

const registerSchema = z.object({
  name: z.string().min(2, "Partner name is required").max(200),
  email: z.string().email("Please enter a valid email"),
  website: z.string().url("Please enter a valid URL").optional().or(z.literal("")),
  description: z.string().min(50, "Please provide at least 50 characters").max(2000),
  industry: z.string().min(1, "Please select an industry"),
  country: z.string().min(1, "Please select a country"),
  contactPerson: z.string().min(2, "Contact person name is required").max(200),
  contactPhone: z.string().min(6, "Please enter a valid phone number").max(50),
});

type RegisterFormData = z.infer<typeof registerSchema>;

export default function PartnerRegisterPage() {
  const registerMutation = useRegisterPartner();
  const [isSuccess, setIsSuccess] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      website: "",
      description: "",
      industry: "",
      country: "",
      contactPerson: "",
      contactPhone: "",
    },
  });

  const selectedCountry = watch("country");

  const onSubmit = async (data: RegisterFormData) => {
    try {
      await registerMutation.mutateAsync({
        ...data,
        website: data.website || undefined,
      });
      setIsSuccess(true);
    } catch {
      // Error is handled by mutation
    }
  };

  if (isSuccess) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-background to-muted/30 p-4">
        <div className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-5 text-center shadow-sm sm:p-7">
          <div className="mx-auto w-16 h-16 bg-emerald-500/10 rounded-full flex items-center justify-center">
            <CheckCircle className="h-8 w-8 text-emerald-700 dark:text-emerald-300" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold">Registration Submitted!</h1>
            <p className="text-muted-foreground">
              Thank you for registering. Our team will review your application and
              get back to you within 2-3 business days.
            </p>
          </div>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              You&apos;ll receive a confirmation email with further instructions.
            </p>
            <Button asChild variant="outline">
              <Link href="/partners/login">Go to Login</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/partners/login" className="flex items-center gap-2 font-bold tracking-tight">
            <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} />
            ATF AI Challenge
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Register Your Partner</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">Register your organization to submit briefs for AI Challenge teams.</p>
        </div>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6 rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
          {/* Partner Info */}
          <div className="space-y-4">
            <h2 className="text-lg font-bold tracking-tight">Partner Details</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="name">Partner Name *</Label>
                <Input
                  id="name"
                  placeholder="Enter organization name"
                  {...register("name")}
                />
                {errors.name && (
                  <p className="text-sm text-destructive">{errors.name.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="industry">Industry *</Label>
                <select
                  id="industry"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  {...register("industry")}
                >
                  <option value="">Select industry</option>
                  {INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>{ind}</option>
                  ))}
                </select>
                {errors.industry && (
                  <p className="text-sm text-destructive">{errors.industry.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="country">Country *</Label>
                <select
                  id="country"
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  {...register("country")}
                >
                  <option value="">Select country</option>
                  {AFRICAN_COUNTRIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {errors.country && (
                  <p className="text-sm text-destructive">{errors.country.message}</p>
                )}
              </div>

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="website">Website (optional)</Label>
                <Input
                  id="website"
                  type="url"
                  placeholder="https://example.com"
                  {...register("website")}
                />
                {errors.website && (
                  <p className="text-sm text-destructive">{errors.website.message}</p>
                )}
              </div>

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="description">About Your Partner *</Label>
                <Textarea
                  id="description"
                  rows={4}
                  placeholder="Tell us about your organization, its mission, and why you want to participate in the AI Challenge..."
                  {...register("description")}
                />
                {errors.description && (
                  <p className="text-sm text-destructive">{errors.description.message}</p>
                )}
              </div>
            </div>
          </div>

          {/* Contact Info */}
          <div className="space-y-4">
            <h2 className="text-lg font-bold tracking-tight">Contact Information</h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="contactPerson">Contact Person *</Label>
                <Input
                  id="contactPerson"
                  placeholder="Full name"
                  {...register("contactPerson")}
                />
                {errors.contactPerson && (
                  <p className="text-sm text-destructive">{errors.contactPerson.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="contactPhone">Phone Number *</Label>
                <Controller
                  name="contactPhone"
                  control={control}
                  render={({ field }) => (
                    <PhoneInput
                      id="contactPhone"
                      value={field.value}
                      onChange={field.onChange}
                      defaultCountry={getCountryCode(selectedCountry)}
                      error={!!errors.contactPhone}
                    />
                  )}
                />
                {errors.contactPhone && (
                  <p className="text-sm text-destructive">{errors.contactPhone.message}</p>
                )}
              </div>

              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="email">Email Address *</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="contact@organization.com"
                  {...register("email")}
                />
                <p className="text-xs text-muted-foreground">
                  This will be used for login and all communications
                </p>
                {errors.email && (
                  <p className="text-sm text-destructive">{errors.email.message}</p>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <Link
              href="/partners/login"
              className="text-sm text-muted-foreground hover:text-foreground"
            >
              Already registered? Sign in
            </Link>
            <Button type="submit" disabled={isSubmitting || registerMutation.isPending}>
              {(isSubmitting || registerMutation.isPending) && (
                <Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" />
              )}
              Submit Registration
              <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
