"use client";

import { useState } from "react";
import { CalendarDays, CalendarOff, Pencil, Plus, Trash2 } from "lucide-react";
import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { toast } from "sonner";
import { MentorLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PortalPageHeader } from "@/components/ui/portal-page";
import {
  DAY_OF_WEEK_LABELS, DayOfWeek,
  useMyAvailability, useAddAvailabilitySlot, useUpdateAvailabilitySlot, useDeleteAvailabilitySlot,
  useMyExceptions, useAddException, useAddDateRangeException, useDeleteException,
  type AvailabilityException, type AvailabilitySlot, type CreateAvailabilitySlotDto,
} from "@/lib/api/hooks/use-mentor-availability";

const week = [DayOfWeek.MONDAY, DayOfWeek.TUESDAY, DayOfWeek.WEDNESDAY, DayOfWeek.THURSDAY, DayOfWeek.FRIDAY, DayOfWeek.SATURDAY, DayOfWeek.SUNDAY];
const defaultSlot = { dayOfWeek: DayOfWeek.MONDAY, startTime: "09:00", endTime: "12:00", durationMinutes: 45, bufferMinutes: 15 };
const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring";

type AvailabilityDialog =
  | { kind: "slot"; existing?: AvailabilitySlot }
  | { kind: "time-off"; range: boolean }
  | { kind: "delete-slot"; slot: AvailabilitySlot }
  | { kind: "delete-time-off"; days: AvailabilityException[] };

function groupExceptions(exceptions: AvailabilityException[]) {
  const groups: AvailabilityException[][] = [];
  for (const day of [...exceptions].sort((a, b) => a.date.localeCompare(b.date))) {
    const previous = groups.at(-1);
    const lastDay = previous?.at(-1);
    if (previous && lastDay && day.isUnavailable === lastDay.isUnavailable && day.reason === lastDay.reason &&
      differenceInCalendarDays(parseISO(day.date), parseISO(lastDay.date)) === 1) {
      previous.push(day);
    } else {
      groups.push([day]);
    }
  }
  return groups;
}

function dateRangeLabel(days: AvailabilityException[]) {
  if (days.length === 1) return format(parseISO(days[0].date), "EEE, MMM d, yyyy");
  return `${format(parseISO(days[0].date), "MMM d, yyyy")} – ${format(parseISO(days[days.length - 1].date), "MMM d, yyyy")}`;
}

function SlotForm({ initial, busy, onSubmit, onCancel }: {
  initial: CreateAvailabilitySlotDto;
  busy: boolean;
  onSubmit: (slot: CreateAvailabilitySlotDto) => Promise<void>;
  onCancel: () => void;
}) {
  const [slot, setSlot] = useState(initial);

  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (slot.endTime <= slot.startTime) {
        toast.error("End time must be later than start time.");
        return;
      }
      void onSubmit(slot);
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="slot-day">Day of week</Label>
          <select id="slot-day" className={selectClass} value={slot.dayOfWeek} onChange={(event) => setSlot({ ...slot, dayOfWeek: Number(event.target.value) as DayOfWeek })}>
            {week.map((day) => <option key={day} value={day}>{DAY_OF_WEEK_LABELS[day]}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-timezone">Time zone</Label>
          <Input id="slot-timezone" required value={slot.timezone ?? ""} onChange={(event) => setSlot({ ...slot, timezone: event.target.value })} placeholder="Africa/Accra" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-start">Start time</Label>
          <Input id="slot-start" type="time" required value={slot.startTime} onChange={(event) => setSlot({ ...slot, startTime: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-end">End time</Label>
          <Input id="slot-end" type="time" required value={slot.endTime} onChange={(event) => setSlot({ ...slot, endTime: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-length">Session duration</Label>
          <select id="slot-length" className={selectClass} value={slot.durationMinutes} onChange={(event) => setSlot({ ...slot, durationMinutes: Number(event.target.value) })}>
            {Array.from(new Set([30, 45, 60, initial.durationMinutes ?? 45])).sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{minutes} minutes</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="slot-buffer">Buffer between sessions</Label>
          <select id="slot-buffer" className={selectClass} value={slot.bufferMinutes} onChange={(event) => setSlot({ ...slot, bufferMinutes: Number(event.target.value) })}>
            {Array.from(new Set([0, 10, 15, 30, initial.bufferMinutes ?? 15])).sort((a, b) => a - b).map((minutes) => <option key={minutes} value={minutes}>{minutes ? `${minutes} minutes` : "No buffer"}</option>)}
          </select>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save slot"}</Button>
      </DialogFooter>
    </form>
  );
}

function TimeOffForm({ range, today, busy, onSubmit, onCancel }: {
  range: boolean;
  today: string;
  busy: boolean;
  onSubmit: (dates: { startDate: string; endDate: string; reason: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const [dates, setDates] = useState({ startDate: today, endDate: range ? format(addDays(parseISO(today), 7), "yyyy-MM-dd") : today, reason: range ? "Vacation" : "" });

  return (
    <form className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      void onSubmit(dates);
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="time-off-start">{range ? "Start date" : "Date"}</Label>
          <Input id="time-off-start" type="date" value={dates.startDate} required onChange={(event) => setDates({ ...dates, startDate: event.target.value })} />
        </div>
        {range && <div className="space-y-2">
          <Label htmlFor="time-off-end">End date</Label>
          <Input id="time-off-end" type="date" min={dates.startDate} value={dates.endDate} required onChange={(event) => setDates({ ...dates, endDate: event.target.value })} />
        </div>}
      </div>
      <div className="space-y-2">
        <Label htmlFor="time-off-reason">Reason (optional)</Label>
        <Input id="time-off-reason" value={dates.reason} onChange={(event) => setDates({ ...dates, reason: event.target.value })} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save time off"}</Button>
      </DialogFooter>
    </form>
  );
}

function AvailabilityContent() {
  const [dialog, setDialog] = useState<AvailabilityDialog | null>(null);
  const [deletingDays, setDeletingDays] = useState(false);
  const today = format(new Date(), "yyyy-MM-dd");
  const availability = useMyAvailability();
  const exceptions = useMyExceptions(today, format(addDays(parseISO(today), 90), "yyyy-MM-dd"));
  const addSlot = useAddAvailabilitySlot();
  const updateSlot = useUpdateAvailabilitySlot();
  const deleteSlot = useDeleteAvailabilitySlot();
  const addException = useAddException();
  const addRange = useAddDateRangeException();
  const deleteException = useDeleteException();
  const busy = addSlot.isPending || updateSlot.isPending || deleteSlot.isPending || addException.isPending || addRange.isPending || deletingDays;
  const existing = dialog?.kind === "slot" ? dialog.existing : undefined;
  const close = () => setDialog(null);
  const defaultTimezone = availability.data?.defaultTimezone || "Africa/Nairobi";

  async function saveSlot(slot: CreateAvailabilitySlotDto) {
    const timezone = slot.timezone?.trim();
    if (!timezone) {
      toast.error("Enter the time zone for this slot.");
      return;
    }
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: timezone });
    } catch {
      toast.error("Enter a valid time zone, such as Africa/Accra or UTC.");
      return;
    }
    try {
      if (existing) await updateSlot.mutateAsync({ slotId: existing.id, ...slot, timezone });
      else await addSlot.mutateAsync({ ...slot, timezone });
      toast.success(existing ? "Availability slot updated" : "Availability slot added");
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t save this slot.");
    }
  }

  async function saveTimeOff(dates: { startDate: string; endDate: string; reason: string }) {
    if (dialog?.kind !== "time-off") return;
    try {
      if (dialog.range) await addRange.mutateAsync({ ...dates, reason: dates.reason.trim() || undefined });
      else await addException.mutateAsync({ date: dates.startDate, isUnavailable: true, reason: dates.reason.trim() || undefined });
      toast.success("Time off added");
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t save time off.");
    }
  }

  async function remove() {
    if (dialog?.kind === "delete-slot") {
      try {
        await deleteSlot.mutateAsync(dialog.slot.id);
        toast.success("Slot deleted");
        close();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn’t delete this slot.");
      }
    } else if (dialog?.kind === "delete-time-off") {
      setDeletingDays(true);
      let removed = 0;
      try {
        for (const day of dialog.days) {
          await deleteException.mutateAsync(day.id);
          removed++;
        }
        toast.success("Time off removed");
        close();
      } catch {
        toast.error(removed ? `Removed ${removed} of ${dialog.days.length} days. Select the remaining dates to retry.` : "Couldn’t remove time off. Try again.");
        if (removed) close();
      } finally {
        setDeletingDays(false);
      }
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PortalPageHeader title="Your Availability" description="Set recurring hours for team bookings and block dates when you’re unavailable." />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="weekly-schedule" className="min-w-0 rounded-2xl border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5">
            <div>
              <h2 id="weekly-schedule" className="flex items-center gap-2 font-bold tracking-tight"><CalendarDays aria-hidden className="size-4 text-primary" /> Weekly Schedule</h2>
              {availability.data && <p className="mt-1 text-xs text-muted-foreground">{availability.data.totalWeeklySlots} bookable slots per week</p>}
            </div>
            <Button size="sm" onClick={() => setDialog({ kind: "slot" })} disabled={!availability.data || availability.isError}><Plus aria-hidden className="size-4" /> Add Slot</Button>
          </div>
          {availability.isPending ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading your weekly schedule…</p> :
            availability.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">Couldn’t load your schedule. <Button size="sm" variant="outline" onClick={() => void availability.refetch()}>Try again</Button></div> :
            !availability.data.slots.length ? <p className="p-4 text-sm text-muted-foreground">Add a recurring time slot so teams can book a session with you.</p> :
            <div className="divide-y">
              {week.map((day) => {
                const slots = availability.data.slots.filter((slot) => slot.dayOfWeek === day).sort((a, b) => a.startTime.localeCompare(b.startTime));
                if (!slots.length) return null;
                return (
                  <div key={day} className="space-y-2 px-4 py-3.5 sm:px-5">
                    <h3 className="text-sm font-bold">{DAY_OF_WEEK_LABELS[day]}</h3>
                    <ul className="space-y-2">
                      {slots.map((slot) => {
                        const time = `${slot.startTime.slice(0, 5)}–${slot.endTime.slice(0, 5)}`;
                        return (
                          <li key={slot.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted/55 p-3">
                            <div className="min-w-0 flex-1 basis-36">
                              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">{time}{!slot.isActive && <Badge variant="outline">Inactive</Badge>}</div>
                              <p className="mt-1 break-words text-xs text-muted-foreground">{slot.timezone || defaultTimezone} · {slot.durationMinutes} min · {slot.slotCount} bookable slots</p>
                            </div>
                            <div className="flex shrink-0 gap-1">
                              <Button size="icon" variant="ghost" aria-label={`Edit ${DAY_OF_WEEK_LABELS[day]} ${time}`} onClick={() => setDialog({ kind: "slot", existing: slot })}><Pencil aria-hidden className="size-4" /></Button>
                              <Button size="icon" variant="ghost" className="text-destructive" aria-label={`Delete ${DAY_OF_WEEK_LABELS[day]} ${time}`} onClick={() => setDialog({ kind: "delete-slot", slot })}><Trash2 aria-hidden className="size-4" /></Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>}
        </section>

        <section aria-labelledby="time-off" className="min-w-0 rounded-2xl border bg-card shadow-sm">
          <div className="space-y-3 border-b p-4 sm:px-5">
            <h2 id="time-off" className="flex items-center gap-2 font-bold tracking-tight"><CalendarOff aria-hidden className="size-4 text-primary" /> Time Off &amp; Exceptions</h2>
            <p className="text-sm text-muted-foreground">Exceptions for the next 90 days.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "time-off", range: false })}><Plus aria-hidden className="size-4" /> Single Day</Button>
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "time-off", range: true })}>Date Range</Button>
            </div>
          </div>
          {exceptions.isPending ? <p role="status" className="p-4 text-sm text-muted-foreground">Loading exceptions…</p> :
            exceptions.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">Couldn’t load exceptions. <Button size="sm" variant="outline" onClick={() => void exceptions.refetch()}>Try again</Button></div> :
            !exceptions.data.length ? <p className="p-4 text-sm text-muted-foreground">No time off scheduled.</p> :
            <ul className="divide-y">
              {groupExceptions(exceptions.data).map((days) => {
                const dateLabel = dateRangeLabel(days);
                return (
                  <li key={days[0].id} className="flex items-start justify-between gap-2 px-4 py-3 sm:px-5">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{dateLabel}</p>
                      <p className="mt-1 break-words text-sm text-muted-foreground">{days[0].reason || (days[0].isUnavailable ? "Unavailable" : "Custom availability")}{days.length > 1 && ` · ${days.length} days`}</p>
                    </div>
                    <Button size="icon" variant="ghost" className="shrink-0 text-destructive" aria-label={`Remove exception for ${dateLabel}`} onClick={() => setDialog({ kind: "delete-time-off", days })}><Trash2 aria-hidden className="size-4" /></Button>
                  </li>
                );
              })}
            </ul>}
        </section>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open && !busy) close(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {dialog?.kind === "slot" && (
            <>
              <DialogHeader><DialogTitle>{existing ? "Edit Availability Slot" : "Add Availability Slot"}</DialogTitle><DialogDescription>Set the weekly hours and time zone teams will book against.</DialogDescription></DialogHeader>
              <SlotForm initial={existing ? { dayOfWeek: existing.dayOfWeek, startTime: existing.startTime.slice(0, 5), endTime: existing.endTime.slice(0, 5), durationMinutes: existing.durationMinutes, bufferMinutes: existing.bufferMinutes, timezone: existing.timezone || defaultTimezone } : { ...defaultSlot, timezone: defaultTimezone }} busy={busy} onSubmit={saveSlot} onCancel={close} />
            </>
          )}
          {dialog?.kind === "time-off" && (
            <>
              <DialogHeader><DialogTitle>{dialog.range ? "Add a Date Range" : "Add Day Off"}</DialogTitle><DialogDescription>Block bookings during the dates you select.</DialogDescription></DialogHeader>
              <TimeOffForm range={dialog.range} today={today} busy={busy} onSubmit={saveTimeOff} onCancel={close} />
            </>
          )}
          {(dialog?.kind === "delete-slot" || dialog?.kind === "delete-time-off") && (
            <>
              <DialogHeader>
                <DialogTitle>{dialog.kind === "delete-slot" ? "Delete Availability Slot" : "Remove Time Off"}</DialogTitle>
                <DialogDescription>{dialog.kind === "delete-slot" ? "Remove this recurring slot from your weekly schedule?" : `Remove the exception for ${dateRangeLabel(dialog.days)}?`}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
                <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{busy ? "Removing…" : "Remove"}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function MentorAvailabilityPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><AvailabilityContent /></MentorLayout></ProtectedRoute>;
}
