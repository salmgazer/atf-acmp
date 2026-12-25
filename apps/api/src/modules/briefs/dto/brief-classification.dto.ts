import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf } from "class-validator";

/** Classification corrections do not reopen approval or edit the brief's content. */
export class UpdateBriefClassificationDto {
  @IsUUID()
  verticalId: string;

  @IsInt()
  @Min(1)
  expectedVersion: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
