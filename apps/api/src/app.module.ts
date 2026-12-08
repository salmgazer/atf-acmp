import { TeamWorkflowModule } from "./modules/team-workflow/team-workflow.module";
import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ThrottlerModule } from "@nestjs/throttler";
import { DEFAULT_RATE_LIMITS, RateLimitGuard } from "./common/guards/rate-limit.guard";
import { ScheduleModule } from "@nestjs/schedule";
import { AuthModule } from "./auth/auth.module";
import { JwtAuthGuard } from "./auth/guards/jwt-auth.guard";
import { ParticipantViewGuard } from "./auth/participant-view.guard";
import { ParticipantViewInterceptor, ParticipantViewQueryGuard } from "./auth/participant-view.interceptor";
import { ResourceAccessGuard } from "./common/guards/resource-access.guard";
import { BriefUndertakingGuard } from "./common/guards/brief-undertaking.guard";
import { RolesGuard } from "./auth/guards/roles.guard";
import { EmailModule } from "./email/email.module";
import { HealthModule } from "./health/health.module";
import { UsersModule } from "./modules/users/users.module";
import { CohortsModule } from "./modules/cohorts/cohorts.module";
import { VerticalsModule } from "./modules/verticals/verticals.module";
import { TeamsModule } from "./modules/teams/teams.module";
import { BriefsModule } from "./modules/briefs/briefs.module";
import { BriefEventsModule } from "./modules/brief-events/brief-events.module";
import { ParticipantsModule } from "./modules/participants/participants.module";
import { MentorsModule } from "./modules/mentors/mentors.module";
import { OrganizationsModule } from "./modules/organizations/organizations.module";
import { NotificationsModule } from "./modules/notifications/notifications.module";
import { MatchingModule } from "./modules/matching/matching.module";
import { ChatModule } from "./modules/chat/chat.module";
import { ForumModule } from "./modules/forum/forum.module";
import { SubmissionsModule } from "./modules/submissions/submissions.module";
import { GitHubModule } from "./modules/github/github.module";
import { JournalsModule } from "./modules/journals/journals.module";
import { ResourcesModule } from "./modules/resources/resources.module";
import { PeerReviewsModule } from "./modules/peer-reviews/peer-reviews.module";
import { EvaluationsModule } from "./modules/evaluations/evaluations.module";
import { DashboardModule } from "./modules/dashboard/dashboard.module";
import { LeaderboardModule } from "./modules/leaderboard/leaderboard.module";
import { CertificatesModule } from "./modules/certificates/certificates.module";
import { AnnouncementsModule } from "./modules/announcements/announcements.module";
import { SetupModule } from "./modules/setup/setup.module";
import { AuditModule } from "./modules/audit/audit.module";
import { ActivityModule } from "./modules/activity/activity.module";
import { PublicModule } from "./modules/public/public.module";
import { CalendarModule } from "./modules/calendar/calendar.module";
import { UploadModule } from "./common/services/upload.module";
import { CacheModule } from "./common/cache/cache.module";
import { GlobalExceptionFilter } from "./common/filters/http-exception.filter";
import { ActivityInterceptor } from "./common/interceptors/activity.interceptor";
import { SafeContentInterceptor } from "./common/interceptors/safe-content.interceptor";
import configuration from "./config/configuration";
import { dataSourceOptions } from "./database/data-source";

@Module({
  imports: [
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),

    // Per verified account (or client IP for anonymous, non-auth endpoints).
    ThrottlerModule.forRoot(DEFAULT_RATE_LIMITS),

    // Task Scheduling
    ScheduleModule.forRoot(),

    // Database
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: () => dataSourceOptions,
      inject: [ConfigService],
    }),

    // Redis Cache (global)
    CacheModule,

    // Core modules
    EmailModule,
    HealthModule,

    // Feature modules
    AuthModule,
    UsersModule,
    CohortsModule,
    VerticalsModule,
    TeamsModule,
    BriefsModule,
    BriefEventsModule,
    ParticipantsModule,
    MentorsModule,
    OrganizationsModule,
    NotificationsModule,
    MatchingModule,
    ChatModule,
    ForumModule,
    SubmissionsModule,
    TeamWorkflowModule,
    GitHubModule,
    JournalsModule,
    ResourcesModule,
    PeerReviewsModule,
    EvaluationsModule,
    DashboardModule,
    LeaderboardModule,
    CertificatesModule,
    AnnouncementsModule,
    SetupModule,
    AuditModule,
    ActivityModule,
    PublicModule,
    CalendarModule,
    UploadModule,
  ],
  providers: [
    ParticipantViewQueryGuard,
    { provide: APP_GUARD, useClass: ParticipantViewGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ResourceAccessGuard },
    { provide: APP_GUARD, useClass: BriefUndertakingGuard },
    { provide: APP_INTERCEPTOR, useClass: ParticipantViewInterceptor },
    { provide: APP_INTERCEPTOR, useClass: SafeContentInterceptor },
    // Global exception filter
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    // Global rate limiting guard
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
    // Global activity logging interceptor
    {
      provide: APP_INTERCEPTOR,
      useClass: ActivityInterceptor,
    },
  ],
})
export class AppModule {}
