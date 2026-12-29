import { EvaluationsService } from "./evaluations.service";

describe("Staff activity failure guidance", () => {
  function setup(job: any, submission: any = null) {
    const service: any = Object.create(EvaluationsService.prototype);
    service.getJob = jest.fn().mockResolvedValue(job);
    service.telemetry = {activity:jest.fn().mockResolvedValue({events:[],calls:[],spend:null})};
    service.submissionRepo={findOne:jest.fn().mockResolvedValue(submission),save:jest.fn(),update:jest.fn()};
    return service;
  }
  it("explains a current evaluation failure above its redacted technical log", async () => {
    const service=setup({id:'job',status:'failed',error:'Failed to parse AI evaluation response',stage:{number:4,name:'Team warmup'}});
    const result=await service.getActivity('job');
    expect(result.job.failureGuidance.code).toBe('invalid_assessment_response');
    expect(result.job.failureGuidance.actions.join(' ')).toContain('Retry');
    expect(service.submissionRepo.findOne).not.toHaveBeenCalled();
  });
  it("shows the evidence problem saved by an old worker without altering records or publishing it", async () => {
    const job={id:'job',status:'completed',teamId:'team',stageId:'warmup',stage:{workflowKey:'warmup'},startedAt:new Date('2026-12-18T10:30:00Z'),completedAt:new Date('2026-12-18T10:33:32Z')};
    const sub={id:'sub',version:1,status:'rejected',feedback:{warmup:{passed:false,checkedAt:'2026-12-18T10:33:31Z',summary:'The deployment must serve a publicly accessible HTML web app (HTTP 200)'}}};
    const service=setup(job,sub),before=JSON.stringify({job,sub});
    const result=await service.getActivity('job');
    expect(result.job.failureGuidance.code).toBe('deployment_access');
    expect(result.job.error).toContain('HTTP 200');expect(result.job.status).toBe('completed');
    expect(service.submissionRepo.save).not.toHaveBeenCalled();expect(service.submissionRepo.update).not.toHaveBeenCalled();
    expect(JSON.stringify({job,sub})).toBe(before);
  });
});
