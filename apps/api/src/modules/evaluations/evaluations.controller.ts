import { participantEvaluationView } from "@/common/services/evaluation-publication";
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  UseInterceptors,
} from "@nestjs/common";
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiParam,
} from "@nestjs/swagger";
import { JwtAuthGuard } from "@/auth/guards/jwt-auth.guard";
import { RolesGuard } from "@/auth/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { CurrentUser } from "@/common/decorators/current-user.decorator";
import { Role } from "@/database/entities/user.entity";
import { EvaluationsService } from "./evaluations.service";
import {
  TriggerEvaluationDto,
  TriggerSingleEvaluationDto,
  RequeueEvaluationJobsDto,
  EvaluationStageScopeDto,
  EvaluationQueryDto,
  JobQueryDto,
  EvaluationSpendQueryDto,
  EvaluationSpendBreakdownDto,
  SubmitHumanScoreDto,
  UpdateAIWeightDto,
  PublishEvaluationsDto,
} from "./dto/evaluation.dto";
import { Audit } from "@/common/decorators/audit.decorator";
import { AuditInterceptor } from "@/common/interceptors/audit.interceptor";
import { AuditAction } from "@/database/entities/audit-log.entity";

@ApiTags("evaluations-admin")
@Controller("admin/evaluations")
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(AuditInterceptor)
@Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER)
@ApiBearerAuth()
export class EvaluationsController {
  constructor(private readonly evaluationsService: EvaluationsService) {}

  // ============ Trigger Endpoints ============

  @Post("trigger")
  @ApiOperation({ summary: "Trigger batch AI evaluation for a cohort stage" })
  @ApiResponse({ status: 201, description: "Batch evaluation triggered" })
  @ApiResponse({ status: 400, description: "Invalid parameters" })
  async triggerBatchEvaluation(@Body() dto: TriggerEvaluationDto) {
    return this.evaluationsService.triggerBatchEvaluation(dto);
  }

  @Post("trigger/single")
  @ApiOperation({ summary: "Trigger AI evaluation for a single submission" })
  @ApiResponse({ status: 201, description: "Evaluation triggered" })
  @ApiResponse({ status: 404, description: "Submission not found" })
  async triggerSingleEvaluation(@Body() dto: TriggerSingleEvaluationDto) {
    return this.evaluationsService.triggerSingleEvaluation(dto);
  }

  // ============ Queue Management ============

  @Get("queue/status")
  @ApiOperation({ summary: "Get evaluation queue status" })
  @ApiResponse({ status: 200, description: "Queue status" })
  async getQueueStatus() {
    return this.evaluationsService.getQueueStatus();
  }

  @Post("queue/pause")
  @Audit({ action: AuditAction.UPDATE, entityType: "EvaluationQueue", getDescription: () => "Paused evaluation processing for one cohort stage" })
  @ApiOperation({ summary: "Pause the evaluation queue" })
  @ApiResponse({ status: 200, description: "Queue paused" })
  async pauseQueue(@Body() dto: EvaluationStageScopeDto) {
    await this.evaluationsService.pauseQueue(dto);
    return { message: "Queue paused" };
  }

  @Post("queue/resume")
  @Audit({ action: AuditAction.UPDATE, entityType: "EvaluationQueue", getDescription: () => "Activated evaluation processing for one cohort stage" })
  @ApiOperation({ summary: "Activate the selected stage independently of other queues" })
  @ApiResponse({ status: 200, description: "Queue resumed" })
  async resumeQueue(@Body() dto: EvaluationStageScopeDto) {
    await this.evaluationsService.resumeQueue(dto);
    return { message: "Selected stage activated" };
  }

  @Delete("queue/clear")
  @ApiOperation({ summary: "Clear all pending jobs from the queue" })
  @ApiResponse({ status: 200, description: "Queue cleared" })
  async clearQueue() {
    const count = await this.evaluationsService.clearQueue();
    return { message: `Cleared ${count} jobs from queue` };
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("spend")
  @ApiOperation({ summary: "Measured AI usage and estimated spend across all matching jobs, including retries" })
  getSpend(@Query() query: EvaluationSpendQueryDto) {
    return this.evaluationsService.getSpend(query.cohortId, query.stageId);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("spend/breakdown")
  @ApiOperation({ summary: "Break down estimated AI spend by stage, model and paginated provider request" })
  getSpendBreakdown(@Query() query: EvaluationSpendBreakdownDto) {
    return this.evaluationsService.getSpendBreakdown(query);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("jobs/:id/activity")
  @ApiOperation({ summary: "Read evaluation activity and per-request usage" })
  getActivity(@Param("id", ParseUUIDPipe) id: string) {
    return this.evaluationsService.getActivity(id);
  }

  // ============ Job Management ============

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("publication/readiness")
  @ApiOperation({ summary: "Count all current assessments ready to publish for a cohort stage" })
  getPublicationReadiness(@Query() scope: EvaluationStageScopeDto) {
    return this.evaluationsService.getPublicationReadiness(scope);
  }

  @Post("publish/stage")
  @Audit({ action: AuditAction.STATUS_CHANGE, entityType: "Evaluation", getDescription: result => `Published ${result?.published ?? 0} ready stage evaluations` })
  @ApiOperation({ summary: "Publish all ready assessments in one cohort stage across every page" })
  publishStageEvaluations(@Body() scope: EvaluationStageScopeDto, @CurrentUser("id") publisherId: string) {
    return this.evaluationsService.publishStageEvaluations(scope, publisherId);
  }

  @Post("jobs/requeue")
  @Audit({ action: AuditAction.CREATE, entityType: "EvaluationJob", getDescription: () => "Re-enqueued eligible failed or cancelled evaluation jobs" })
  @ApiOperation({ summary: "Re-enqueue failed or cancelled jobs for one cohort and stage, retaining attempt history" })
  requeueJobs(@Body() dto: RequeueEvaluationJobsDto) {
    return this.evaluationsService.requeueJobs(dto);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("jobs")
  @ApiOperation({ summary: "Get evaluation jobs with filters" })
  @ApiResponse({ status: 200, description: "List of jobs" })
  async getJobs(@Query() query: JobQueryDto) {
    return this.evaluationsService.getJobs(query);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("jobs/:id")
  @ApiOperation({ summary: "Get a specific evaluation job" })
  @ApiParam({ name: "id", description: "Job ID" })
  @ApiResponse({ status: 200, description: "Job details" })
  @ApiResponse({ status: 404, description: "Job not found" })
  async getJob(@Param("id", ParseUUIDPipe) id: string) {
    return this.evaluationsService.getJob(id);
  }

  @Post("jobs/:id/retry")
  @ApiOperation({ summary: "Re-enqueue a failed or cancelled evaluation job with fresh attempts" })
  @ApiParam({ name: "id", description: "Job ID" })
  @ApiResponse({ status: 200, description: "Job retried" })
  async retryJob(@Param("id", ParseUUIDPipe) id: string) {
    return this.evaluationsService.retryFailedJob(id);
  }

  @Post("jobs/:id/cancel")
  @ApiOperation({ summary: "Cancel a pending evaluation job" })
  @ApiParam({ name: "id", description: "Job ID" })
  @ApiResponse({ status: 200, description: "Job cancelled" })
  async cancelJob(@Param("id", ParseUUIDPipe) id: string) {
    return this.evaluationsService.cancelJob(id);
  }

  // ============ Evaluation Results ============

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("proposal/:submissionId")
  getProposalReview(@Param("submissionId", ParseUUIDPipe) id: string) {
    return this.evaluationsService.getProposalReview(id);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get()
  @ApiOperation({ summary: "Get evaluations with filters" })
  @ApiResponse({ status: 200, description: "List of evaluations" })
  async getEvaluations(@Query() query: EvaluationQueryDto) {
    return this.evaluationsService.getEvaluations(query);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get("stats/:cohortId/:stageId")
  @ApiOperation({ summary: "Get statistics for a cohort stage evaluations" })
  @ApiParam({ name: "cohortId", description: "Cohort ID" })
  @ApiParam({ name: "stageId", description: "Stage ID" })
  @ApiResponse({ status: 200, description: "Stage statistics" })
  async getStageStats(
    @Param("cohortId", ParseUUIDPipe) cohortId: string,
    @Param("stageId", ParseUUIDPipe) stageId: string,
  ) {
    return this.evaluationsService.getStageStats(cohortId, stageId);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR, Role.VIEWER)
  @Get(":id")
  @ApiOperation({ summary: "Get a specific evaluation" })
  @ApiParam({ name: "id", description: "Evaluation ID" })
  @ApiResponse({ status: 200, description: "Evaluation details" })
  @ApiResponse({ status: 404, description: "Evaluation not found" })
  async getEvaluation(@Param("id", ParseUUIDPipe) id: string) {
    return this.evaluationsService.getEvaluation(id);
  }

  // ============ Human Scoring ============

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR)
  @Post("warmup/:submissionId/human-review")
  @Audit({ action: AuditAction.UPDATE, entityType: "Evaluation", getEntityId: result => result?.id,
    getDescription: () => "Prepared warmup human scoring" })
  prepareWarmupHumanReview(@Param("submissionId", ParseUUIDPipe) id: string) {
    return this.evaluationsService.prepareWarmupHumanReview(id);
  }

  @Roles(Role.SUPER_ADMIN, Role.PROGRAM_MANAGER, Role.EVALUATOR)
  @Post(":id/human-score")
  @Audit({
    action: AuditAction.UPDATE,
    entityType: "Evaluation",
    getEntityId: (result) => result?.id,
    getDescription: (result) => `Submitted human score for evaluation: ${result?.id}`,
  })
  @ApiOperation({ summary: "Submit human evaluator score for an evaluation" })
  @ApiParam({ name: "id", description: "Evaluation ID" })
  @ApiResponse({ status: 200, description: "Human score submitted" })
  async submitHumanScore(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitHumanScoreDto,
    @CurrentUser("id") evaluatorId: string,
  ) {
    return this.evaluationsService.submitHumanScore(id, dto, evaluatorId);
  }

  @Patch(":id/ai-weight")
  @Audit({
    action: AuditAction.UPDATE,
    entityType: "Evaluation",
    getEntityId: (result) => result?.id,
    getDescription: (result) => `Updated AI weight for evaluation: ${result?.id}`,
  })
  @ApiOperation({ summary: "Update AI score weight for an evaluation" })
  @ApiParam({ name: "id", description: "Evaluation ID" })
  @ApiResponse({ status: 200, description: "AI weight updated" })
  async updateAIWeight(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateAIWeightDto,
  ) {
    return this.evaluationsService.updateAIWeight(id, dto.aiWeight);
  }

  // ============ Publishing ============

  @Post("publish")
  @Audit({
    action: AuditAction.STATUS_CHANGE,
    entityType: "Evaluation",
    getDescription: (result) => `Published evaluations`,
  })
  @ApiOperation({ summary: "Publish evaluations to make them visible to teams" })
  @ApiResponse({ status: 200, description: "Evaluations published" })
  async publishEvaluations(@Body() dto: PublishEvaluationsDto, @CurrentUser("id") publisherId: string) {
    const count = await this.evaluationsService.publishEvaluations(dto.evaluationIds, publisherId);
    return { published: count, message: `Published ${count} evaluations` };
  }

  @Post("unpublish")
  @Audit({
    action: AuditAction.STATUS_CHANGE,
    entityType: "Evaluation",
    getDescription: (result) => `Unpublished evaluations`,
  })
  @ApiOperation({ summary: "Unpublish evaluations" })
  @ApiResponse({ status: 200, description: "Evaluations unpublished" })
  async unpublishEvaluations(@Body() dto: PublishEvaluationsDto) {
    const count = await this.evaluationsService.unpublishEvaluations(dto.evaluationIds);
    return { message: `Unpublished ${count} evaluations` };
  }
}

// Participant-facing controller for viewing their evaluations
@ApiTags("evaluations")
@Controller("evaluations")
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ParticipantEvaluationsController {
  constructor(private readonly evaluationsService: EvaluationsService) {}

  @Get("my/:stageId")
  @ApiOperation({ summary: "Get my team evaluation for a specific stage" })
  @ApiParam({ name: "stageId", description: "Stage ID" })
  @ApiResponse({ status: 200, description: "Team evaluation (if published)" })
  async getMyEvaluation(
    @Param("stageId", ParseUUIDPipe) stageId: string,
    @CurrentUser("teamId") teamId: string,
  ) {
    if (!teamId) {
      return null;
    }

    const evaluation = await this.evaluationsService.getEvaluationForTeam(teamId, stageId);

    // Only return if published
    if (!evaluation || !evaluation.isPublished) {
      return null;
    }

    return participantEvaluationView(evaluation);
  }
}
