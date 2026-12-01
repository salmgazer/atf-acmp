import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DataSource, EntityManager, In } from "typeorm";
import { Announcement, AnnouncementAudience as Audience, AnnouncementStatus as Status } from "@/database/entities/announcement.entity";
import { Cohort } from "@/database/entities/cohort.entity";
import { Participant } from "@/database/entities/participant.entity";
import { Team, TeamMember } from "@/database/entities/team.entity";
import { Brief } from "@/database/entities/brief.entity";
import { Vertical } from "@/database/entities/vertical.entity";
import { Mentor } from "@/database/entities/mentor.entity";
import { Organization } from "@/database/entities/organization.entity";
import { sanitizeRichText } from "@/common/services/safe-content";
import { CreateAnnouncementDto, UpdateAnnouncementDto, AnnouncementQueryDto } from "./dto/announcement.dto";

export type AnnouncementRecipient = { id: string; type: "participant" | "mentor" | "organization" };

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);
  constructor(private readonly db: DataSource) {}

  private async validate(manager: EntityManager, item: Pick<Announcement, "title" | "content" | "cohortId" | "audience" | "audienceValue">) {
    if (!item.title.trim() || !sanitizeRichText(item.content).replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim()) throw new BadRequestException("Add an announcement title and message");
    if (!await manager.existsBy(Cohort, { id: item.cohortId })) throw new BadRequestException("Cohort not found");
    if ([Audience.TEAM, Audience.VERTICAL].includes(item.audience)) {
      const ids = [...new Set(item.audienceValue || [])];
      if (!ids.length) throw new BadRequestException("Select at least one team or sector for this audience");
      const count = item.audience === Audience.TEAM
        ? await manager.countBy(Team, { id: In(ids), cohortId: item.cohortId })
        : await manager.countBy(Vertical, { id: In(ids), cohortId: item.cohortId });
      if (count !== ids.length) throw new BadRequestException("All audience selections must belong to this cohort");
    } else item.audienceValue = null;
  }

  private schedule(value: string | null | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    if (!/(Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new BadRequestException("Choose a future schedule with a time zone");
    return date;
  }

  async create(dto: CreateAnnouncementDto, userId: string) {
    return this.db.transaction(async manager => {
      if (dto.publishImmediately && dto.scheduledAt) throw new BadRequestException("Choose publish now or a scheduled time");
      const item = manager.create(Announcement, { title: dto.title.trim(), content: sanitizeRichText(dto.content), cohortId: dto.cohortId, audience: dto.audience || Audience.PARTICIPANT, audienceValue: dto.audienceValue || null, isPinned: !!dto.isPinned, createdById: userId, scheduledAt: this.schedule(dto.scheduledAt), status: dto.scheduledAt ? Status.SCHEDULED : Status.DRAFT });
      await this.validate(manager, item);
      await manager.save(item);
      if (dto.publishImmediately) await this.publishInTransaction(manager, item);
      return item;
    });
  }

  async findAll(query: AnnouncementQueryDto) {
    const { cohortId, status, audience, limit = 20, offset = 0 } = query;
    const qb = this.db.getRepository(Announcement).createQueryBuilder("announcement")
      .leftJoin("announcement.createdBy", "createdBy").addSelect(["createdBy.id", "createdBy.firstName", "createdBy.lastName"])
      .where("announcement.cohortId = :cohortId", { cohortId });
    if (status) qb.andWhere("announcement.status = :status", { status });
    if (audience) qb.andWhere("announcement.audience = :audience", { audience });
    const [data, total] = await qb.orderBy("announcement.isPinned", "DESC").addOrderBy("announcement.createdAt", "DESC").addOrderBy("announcement.id", "DESC").skip(offset).take(limit).getManyAndCount();
    return { data, meta: { total, limit, offset } };
  }

  async findOne(id: string) {
    const item = await this.db.getRepository(Announcement).findOne({ where: { id } });
    if (!item) throw new NotFoundException("Announcement not found");
    return item;
  }

  async update(id: string, dto: UpdateAnnouncementDto) {
    return this.db.transaction(async manager => {
      const item = await manager.findOne(Announcement, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!item) throw new NotFoundException("Announcement not found");
      if (item.publishedAt && (dto.audience !== undefined && dto.audience !== item.audience || dto.audienceValue !== undefined && JSON.stringify([...dto.audienceValue].sort()) !== JSON.stringify([...(item.audienceValue || [])].sort()) || dto.scheduledAt !== undefined || dto.status !== undefined)) throw new BadRequestException("Published audiences and publication times cannot change. Create a new announcement for a new audience.");
      if (dto.status && ![Status.DRAFT, Status.SCHEDULED].includes(dto.status)) throw new BadRequestException("Use Publish or Archive to change publication status");
      if (dto.title !== undefined) item.title = dto.title.trim();
      if (dto.content !== undefined) item.content = sanitizeRichText(dto.content);
      if (dto.audience !== undefined) item.audience = dto.audience;
      if (dto.audienceValue !== undefined) item.audienceValue = dto.audienceValue;
      if (dto.isPinned !== undefined) item.isPinned = dto.isPinned;
      if (dto.scheduledAt !== undefined) { item.scheduledAt = this.schedule(dto.scheduledAt); item.status = item.scheduledAt ? Status.SCHEDULED : Status.DRAFT; }
      if (dto.status === Status.DRAFT) { item.status = Status.DRAFT; item.scheduledAt = null; }
      if (dto.status === Status.SCHEDULED) {
        if (!item.scheduledAt || item.scheduledAt <= new Date()) throw new BadRequestException("Choose a future schedule first");
        item.status = Status.SCHEDULED;
      }
      await this.validate(manager, item);
      return manager.save(item);
    });
  }

  async publish(id: string) {
    return this.db.transaction(async manager => {
      const item = await manager.findOne(Announcement, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!item) throw new NotFoundException("Announcement not found");
      if (item.status === Status.PUBLISHED) return item;
      if (item.publishedAt || item.status === Status.ARCHIVED) throw new BadRequestException("Create a new announcement instead of republishing an archived one");
      await this.publishInTransaction(manager, item);
      return item;
    });
  }

  private async publishInTransaction(manager: EntityManager, item: Announcement, now = new Date()) {
    await this.validate(manager, item);
    const cohort = await manager.findOneByOrFail(Cohort, { id: item.cohortId });
    if (["draft", "archived"].includes(cohort.status)) throw new BadRequestException("Publish announcements only to an accessible cohort");
    item.status = Status.PUBLISHED; item.publishedAt = now; item.scheduledAt = null;
    await manager.save(item);
    const recipients = await this.recipients(manager, item);
    for (let i = 0; i < recipients.length; i += 500) {
      const slice = recipients.slice(i, i + 500);
      await manager.query(`INSERT INTO announcement_deliveries(announcement_id,recipient_id,recipient_type) SELECT $1::uuid,r.id::uuid,r.type FROM jsonb_to_recordset($2::jsonb) AS r(id text,type text) ON CONFLICT DO NOTHING`, [item.id, JSON.stringify(slice)]);
    }
  }

  async archive(id: string) {
    return this.db.transaction(async manager => {
      const item = await manager.findOne(Announcement, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!item) throw new NotFoundException("Announcement not found");
      item.status = Status.ARCHIVED; item.scheduledAt = null;
      await manager.query("UPDATE announcement_deliveries SET status='cancelled' WHERE announcement_id=$1 AND status='pending'", [id]);
      return manager.save(item);
    });
  }

  async delete(id: string) { await this.db.getRepository(Announcement).delete((await this.findOne(id)).id); }

  async audienceOptions(cohortId: string) {
    const [teams, verticals] = await Promise.all([
      this.db.getRepository(Team).find({ where: { cohortId }, select: { id: true, name: true }, order: { name: "ASC" } }),
      this.db.getRepository(Vertical).find({ where: { cohortId }, select: { id: true, name: true }, order: { name: "ASC" } }),
    ]);
    return { teams, verticals };
  }

  async preview(dto: CreateAnnouncementDto) {
    const item = { title: dto.title, content: dto.content, cohortId: dto.cohortId, audience: dto.audience || Audience.PARTICIPANT, audienceValue: dto.audienceValue || null };
    await this.validate(this.db.manager, item);
    const people = await this.recipients(this.db.manager, item);
    return { total: people.length, participants: people.filter(p => p.type === "participant").length, mentors: people.filter(p => p.type === "mentor").length, organizations: people.filter(p => p.type === "organization").length };
  }

  async recipients(manager: EntityManager, item: Pick<Announcement, "cohortId" | "audience" | "audienceValue">): Promise<AnnouncementRecipient[]> {
    const people: AnnouncementRecipient[] = [];
    if ([Audience.ALL, Audience.PARTICIPANT, Audience.TEAM, Audience.VERTICAL].includes(item.audience)) {
      const qb = manager.getRepository(Participant).createQueryBuilder("p").select("p.id").distinct(true)
        .where("p.cohortId=:cohortId AND p.status <> 'inactive' AND p.programmeOptedOut=false", { cohortId: item.cohortId });
      if ([Audience.TEAM, Audience.VERTICAL].includes(item.audience)) {
        if (!item.audienceValue?.length) return [];
        qb.innerJoin(TeamMember, "tm", "tm.participantId=p.id AND tm.status='confirmed'")
          .innerJoin(Team, "t", "t.id=tm.teamId AND t.cohortId=p.cohortId");
        if (item.audience === Audience.TEAM) qb.andWhere("t.id IN (:...ids)", { ids: item.audienceValue });
        else qb.innerJoin(Brief, "b", "b.id=t.briefId").andWhere("b.verticalId IN (:...ids)", { ids: item.audienceValue });
      }
      people.push(...(await qb.getMany()).map(p => ({ id: p.id, type: "participant" as const })));
    }
    if ([Audience.ALL, Audience.MENTOR].includes(item.audience)) people.push(...(await manager.getRepository(Mentor).createQueryBuilder("m").select("m.id").where("m.cohortId=:cohortId AND m.status <> 'inactive'", { cohortId: item.cohortId }).getMany()).map(m => ({ id: m.id, type: "mentor" as const })));
    if ([Audience.ALL, Audience.ORGANIZATION].includes(item.audience)) people.push(...(await manager.find(Organization, { where: { cohortId: item.cohortId, isActive: true, status: "approved" as any }, select: { id: true } })).map(o => ({ id: o.id, type: "organization" as const })));
    return people;
  }

  async visibleQuery(recipient: AnnouncementRecipient, manager = this.db.manager) {
    const account = recipient.type === "participant" ? await manager.findOneBy(Participant, { id: recipient.id }) : recipient.type === "mentor" ? await manager.findOneBy(Mentor, { id: recipient.id }) : await manager.findOneBy(Organization, { id: recipient.id });
    if (!account || account.status === "inactive" || recipient.type === "participant" && (account as Participant).programmeOptedOut || recipient.type === "organization" && (!(account as Organization).isActive || account.status !== "approved")) throw new NotFoundException("Announcement audience not available");
    const qb = manager.getRepository(Announcement).createQueryBuilder("announcement")
      .innerJoin("announcement.cohort", "audienceCohort", "audienceCohort.status NOT IN ('draft','archived')")
      .leftJoin("announcement.createdBy", "createdBy").addSelect(["createdBy.id", "createdBy.firstName", "createdBy.lastName"])
      .where("announcement.cohortId=:cohortId AND announcement.status=:published", { cohortId: account.cohortId, published: Status.PUBLISHED });
    let teamIds: string[] = [], verticalIds: string[] = [];
    if (recipient.type === "participant") {
      const members = await manager.getRepository(TeamMember).createQueryBuilder("tm")
        .innerJoinAndSelect("tm.team", "t", "t.cohortId=:cohortId", { cohortId: account.cohortId })
        .leftJoinAndSelect("t.brief", "b").where("tm.participantId=:id AND tm.status='confirmed'", { id: account.id }).getMany();
      teamIds = members.map(m => m.team.id); verticalIds = members.flatMap(m => m.team.brief?.verticalId ? [m.team.brief.verticalId] : []);
    }
    qb.andWhere(`(announcement.audience=:everyone OR announcement.audience=:role ${recipient.type === "participant" ? "OR (announcement.audience='team' AND announcement.\"audienceValue\" ?| CAST(:teamIds AS text[])) OR (announcement.audience='vertical' AND announcement.\"audienceValue\" ?| CAST(:verticalIds AS text[]))" : ""})`, { everyone: Audience.ALL, role: recipient.type, teamIds, verticalIds });
    return qb;
  }

  async feed(recipient: AnnouncementRecipient, limit = 20, offset = 0) {
    const [data, total] = await (await this.visibleQuery(recipient)).orderBy("announcement.isPinned", "DESC").addOrderBy("announcement.publishedAt", "DESC").addOrderBy("announcement.id", "DESC").skip(offset).take(limit).getManyAndCount();
    const reads = data.length ? await this.db.query("SELECT announcement_id FROM announcement_reads WHERE recipient_id=$1 AND recipient_type=$2 AND announcement_id=ANY($3::uuid[])", [recipient.id, recipient.type, data.map(a => a.id)]) : [];
    const read = new Set(reads.map((r: { announcement_id: string }) => r.announcement_id));
    return { data: data.map(a => ({ ...a, isRead: read.has(a.id) })), meta: { total, limit, offset } };
  }

  async visibleOne(id: string, recipient: AnnouncementRecipient) {
    const item = await (await this.visibleQuery(recipient)).andWhere("announcement.id=:id", { id }).getOne();
    if (!item) throw new NotFoundException("Announcement not found or no longer available");
    return item;
  }

  async markRead(id: string, recipient: AnnouncementRecipient) {
    await this.db.transaction(async manager => {
      const item = await (await this.visibleQuery(recipient, manager)).andWhere("announcement.id=:id", { id }).setLock("pessimistic_write", undefined, ["announcement"]).getOne();
      if (!item) throw new NotFoundException("Announcement not found or no longer available");
      const inserted = await manager.query("INSERT INTO announcement_reads(announcement_id,recipient_id,recipient_type) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING announcement_id", [id, recipient.id, recipient.type]);
      if (inserted.length) await manager.increment(Announcement, { id }, "readCount", 1);
    });
  }

  async publishScheduledAnnouncements(now = new Date()): Promise<number> {
    const due = await this.db.getRepository(Announcement).createQueryBuilder("a")
      .innerJoin("a.cohort", "c", "c.status NOT IN ('draft','archived')")
      .where(`a.status='scheduled' AND a."scheduledAt" <= :now`, { now }).orderBy("a.scheduledAt", "ASC").limit(20).getMany();
    let published = 0;
    for (const candidate of due) {
      try {
        published += await this.db.transaction(async manager => {
          const item = await manager.getRepository(Announcement).createQueryBuilder("a")
            .where("a.id=:id", { id: candidate.id }).setLock("pessimistic_write").setOnLocked("skip_locked").getOne();
          if (!item || item.status !== Status.SCHEDULED || !item.scheduledAt || item.scheduledAt > now) return 0;
          await this.publishInTransaction(manager, item, now);
          return 1;
        });
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        this.logger.warn(`Scheduled announcement ${candidate.id} needs its audience or cohort reviewed`);
      }
    }
    return published;
  }
}
