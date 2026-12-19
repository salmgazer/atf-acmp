"use client";

import { useState, useRef } from "react";
import Image from "next/image";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { PartnerLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { PhoneInput } from "@/components/ui/phone-input";
import {
  useCurrentPartner,
  useUpdatePartner,
  useUploadPartnerLogo,
} from "@/lib/api/hooks/use-organizations";
import {
  Building2,
  Upload,
  Loader2,
  Globe,
  Mail,
  Phone,
  MapPin,
  User,
  CheckCircle,
  Clock,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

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

const profileSchema = z.object({
  name: z.string().min(2, "Partner name is required").max(200),
  website: z.string().url("Please enter a valid URL").optional().or(z.literal("")),
  description: z.string().max(2000).optional(),
  industry: z.string().optional(),
  country: z.string().optional(),
  contactPerson: z.string().max(200).optional(),
  contactPhone: z.string().max(50).optional(),
});

type ProfileFormData = z.infer<typeof profileSchema>;

const statusConfig = {
  pending: { label: "Pending Approval", icon: Clock, color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400" },
  approved: { label: "Approved", icon: CheckCircle, color: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400" },
  rejected: { label: "Rejected", icon: XCircle, color: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400" },
};

function ProfileContent() {
  const { data: organization, isLoading, isError, refetch } = useCurrentPartner();
  const updateMutation = useUpdatePartner();
  const uploadLogoMutation = useUploadPartnerLogo();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    watch,
    formState: { errors, isDirty },
    reset,
  } = useForm<ProfileFormData>({
    resolver: zodResolver(profileSchema),
    values: organization
      ? {
          name: organization.name,
          website: organization.website || "",
          description: organization.description || "",
          industry: organization.industry || "",
          country: organization.country || "",
          contactPerson: organization.contactPerson || "",
          contactPhone: organization.contactPhone || "",
        }
      : undefined,
  });

  const selectedCountry = watch("country");

  const handleLogoClick = () => {
    fileInputRef.current?.click();
  };

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !organization) return;

    // Validate file
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image must be less than 5MB");
      return;
    }

    setIsUploading(true);

    try {
      await uploadLogoMutation.mutateAsync({
        id: organization.id,
        file,
      });
    } catch {
      // Error handled by mutation
    } finally {
      setIsUploading(false);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const onSubmit = async (data: ProfileFormData) => {
    if (!organization) return;

    try {
      await updateMutation.mutateAsync({
        id: organization.id,
        data: { ...data, website: data.website || undefined },
      });
      reset(data);
      void refetch();
    } catch {
      // Keep the form values so the user can correct or retry the update.
    }
  };

  if (isLoading || isError || !organization) {
    return (
      <PartnerLayout>
        {isLoading ? <PortalPageState loading title="Loading partner profile…" /> :
          <PortalPageState title="Couldn’t load your partner profile" icon={Building2} retry={() => void refetch()} />}
      </PartnerLayout>
    );
  }

  const status = statusConfig[organization.status];
  const StatusIcon = status.icon;

  return (
    <PartnerLayout>
      <div className="space-y-6">
        <PortalPageHeader title="Partner Profile" description="Manage your organization’s details and contact information." action={
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${status.color}`}>
            <StatusIcon aria-hidden className="size-4" /> {status.label}
          </span>
        } />

        {organization.status === "rejected" && organization.rejectionReason && (
          <p className={`break-words rounded-xl p-4 text-sm ${status.color}`}>{organization.rejectionReason}</p>
        )}

        <div className="grid items-start gap-5 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2.5fr)]">
          {/* Logo Section */}
          <div className="min-w-0">
            <div className="rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
              <h2 className="mb-4 font-bold tracking-tight">Partner Logo</h2>
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative grid size-20 shrink-0 place-items-center overflow-hidden rounded-xl border bg-muted/50">
                  {organization.logoUrl ? (
                    <Image src={organization.logoUrl} alt={organization.name} fill unoptimized sizes="80px" className="object-contain" />
                  ) : <Building2 aria-hidden className="size-7 text-muted-foreground" />}
                </div>
                <Button variant="outline" size="sm" onClick={handleLogoClick} disabled={isUploading || updateMutation.isPending}>
                  {isUploading ? <Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /> : <Upload aria-hidden className="size-4" />}
                  {isUploading ? "Uploading…" : organization.logoUrl ? "Change logo" : "Upload logo"}
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleLogoChange}
                />
                <p className="w-full text-xs leading-relaxed text-muted-foreground">
                  Recommended: 200x200px, PNG or JPG, max 5MB
                </p>
              </div>

              <Separator className="my-6" />

              {/* Quick Info */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm">
                  <Mail aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-all">{organization.email}</span>
                </div>
                {organization.website && (
                  <div className="flex items-center gap-2 text-sm">
                    <Globe aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <a
                      href={organization.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 break-all text-primary hover:underline"
                    >
                      {organization.website}
                    </a>
                  </div>
                )}
                {organization.country && (
                  <div className="flex items-center gap-2 text-sm">
                    <MapPin aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span>{organization.country}</span>
                  </div>
                )}
                {organization.contactPerson && (
                  <div className="flex items-center gap-2 text-sm">
                    <User aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span>{organization.contactPerson}</span>
                  </div>
                )}
                {organization.contactPhone && (
                  <div className="flex items-center gap-2 text-sm">
                    <Phone aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span>{organization.contactPhone}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Profile Form */}
          <div className="min-w-0">
            <form onSubmit={handleSubmit(onSubmit)} className="rounded-2xl border bg-card p-4 shadow-sm sm:p-6">
              <h2 className="mb-4 text-lg font-bold tracking-tight">Partner Details</h2>

              <div className="space-y-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="name">Partner Name *</Label>
                    <Input id="name" {...register("name")} />
                    {errors.name && (
                      <p className="text-sm text-destructive">{errors.name.message}</p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="industry">Industry</Label>
                    <select
                      id="industry"
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      {...register("industry")}
                    >
                      <option value="">Select industry</option>
                      {INDUSTRIES.map((ind) => (
                        <option key={ind} value={ind}>
                          {ind}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="country">Country</Label>
                    <select
                      id="country"
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      {...register("country")}
                    >
                      <option value="">Select country</option>
                      {AFRICAN_COUNTRIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="website">Website</Label>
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
                    <Label htmlFor="description">About</Label>
                    <Textarea
                      id="description"
                      rows={4}
                      placeholder="Tell us about your organization..."
                      {...register("description")}
                    />
                    {errors.description && (
                      <p className="text-sm text-destructive">{errors.description.message}</p>
                    )}
                  </div>
                </div>

                <Separator />

                <h3 className="font-medium">Contact Information</h3>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="contactPerson">Contact Person</Label>
                    <Input
                      id="contactPerson"
                      placeholder="Full name"
                      {...register("contactPerson")}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="contactPhone">Phone Number</Label>
                    <Controller
                      name="contactPhone"
                      control={control}
                      render={({ field }) => (
                        <PhoneInput
                          id="contactPhone"
                          value={field.value || ""}
                          onChange={field.onChange}
                          defaultCountry={getCountryCode(selectedCountry || "")}
                        />
                      )}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => reset()}
                    disabled={!isDirty}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={!isDirty || updateMutation.isPending || isUploading}
                  >
                    {updateMutation.isPending && (
                      <Loader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" />
                    )}
                    Save Changes
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>

        {/* Version - Mobile only */}
        <p className="text-center text-xs text-muted-foreground lg:hidden py-4">
          Version {process.env.APP_VERSION}
        </p>
      </div>
    </PartnerLayout>
  );
}

export default function PartnerProfilePage() {
  return (
    <ProtectedRoute portal="partner">
      <ProfileContent />
    </ProtectedRoute>
  );
}
