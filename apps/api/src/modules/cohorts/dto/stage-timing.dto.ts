import { IsIn, IsBoolean, IsArray, ValidateNested, IsUUID, IsInt, Min, Max, ArrayMaxSize } from "class-validator";
import { Type } from "class-transformer";
class StageAllowanceDto {
  @IsUUID() stageId: string;
  @IsInt() @Min(1) @Max(3650) allowedDays: number;
}
export class ConfigureStageTimingDto {
  @IsIn(["fixed", "rolling"]) timingMode: "fixed" | "rolling";
  @IsBoolean() formationOpen: boolean;
  @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => StageAllowanceDto) stages: StageAllowanceDto[];
}
